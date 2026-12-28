import type { CancellationToken, editor, IRange, languages, Position } from 'monaco-editor/editor/editor.api'
import type { Range } from 'vscode-languageserver-protocol'
import { create } from 'zustand'
import { languageForPath } from '../../shared/languages'
import { lspLanguage } from '../../shared/servers'
import type { DocEvent } from '../editor/models'
import { errorText } from '../errors'
import { fromRange, toRange } from '../lsp/convert'
import { Rpc } from '../lsp/rpc'
import { toUri } from '../lsp/uri'
import { toast } from '../ui/toast'
import { completable } from './completable'
import { useChoice } from './models'

// GitHub's language server for Copilot: https://github.com/github/copilot-language-server-release
// Its chat messages are the ones GitHub's own plug-in for Xcode uses.

interface Copilot {
  /** Who is signed in. Null: nobody. Undefined: not known yet. */
  user: string | null | undefined
  /** To type in on GitHub while signing in. */
  code: string | null
  /** What GitHub says is wrong, such as an account without Copilot. */
  problem: string | null
}
export const useCopilot = create<Copilot>()(() => ({ user: undefined, code: null, problem: null }))
const { setState: set } = useCopilot

const LF = 1 // monaco EndOfLinePreference.LF

let link: Promise<Rpc> | null = null
let open: Rpc | null = null
let root: string | null = null
/** Loaded late, because it brings the whole editor along. */
let docs: typeof import('../editor/models')

/** Starts it, or gives the one that runs. */
export function connect(): Promise<Rpc> {
  link ??= begin().catch((e: unknown) => {
    link = null
    throw e
  })
  return link
}

let listening = false
function listen(): void {
  if (listening) return
  listening = true
  window.meicode.copilot.onMessage((m) => open?.receive(m))
  window.meicode.copilot.onExit(() => {
    open?.close('GitHub Copilot stopped. Try again.')
    open = link = null
    known.clear()
    set({ user: undefined, code: null })
  })
  docs.onDocEvent(follow)
  useChoice.subscribe(sync)
}

async function begin(): Promise<Rpc> {
  docs = await import('../editor/models')
  listen()
  root = await window.meicode.workspace.root()
  await window.meicode.copilot.start()
  const rpc = new Rpc(window.meicode.copilot.send, { request: answer, notify: hear })
  open = rpc
  const editorInfo = { name: 'Meicode', version: '1' }
  // Without the folder: Copilot would run hooks and read instructions it finds in there.
  await rpc.request('initialize', {
    processId: null,
    workspaceFolders: [],
    capabilities: { window: { showDocument: { support: true } } },
    initializationOptions: { editorInfo, editorPluginInfo: editorInfo }
  })
  rpc.notify('initialized', {})
  rpc.notify('workspace/didChangeConfiguration', { settings: { telemetry: { telemetryLevel: 'off' } } })
  signedIn(await rpc.request<Status>('checkStatus', {}))
  sync()
  return rpc
}

interface Status { status: string; user?: string }
function signedIn(s: Status | null): void {
  const problem = s?.status === 'NotAuthorized' ? 'This GitHub account has no Copilot. Turn it on at github.com/settings/copilot.' : null
  const user = s?.user && s.status !== 'NotSignedIn' ? s.user : null
  set({ user, code: null, problem })
  if (user) useChoice.setState({ copilot: true })
}

/** The connection, once somebody is signed in. */
async function ready(): Promise<Rpc> {
  const rpc = await connect()
  if (!useCopilot.getState().user) throw new Error('Sign in to GitHub Copilot in the AI settings.')
  return rpc
}

export async function signIn(): Promise<void> {
  const rpc = await connect()
  // By another editor on this computer.
  if (useCopilot.getState().user) return
  const asked = await rpc.request<Status & { userCode?: string }>('signIn', {})
  if (asked?.userCode) set({ code: asked.userCode, problem: null })
  else signedIn(asked)
}

/** Opens GitHub, where the code is typed in, and waits until that is done. */
export async function finishSignIn(): Promise<void> {
  const { code } = useCopilot.getState()
  if (!code) return
  await navigator.clipboard.writeText(code)
  const rpc = await connect()
  try {
    signedIn(await rpc.request<Status>('workspace/executeCommand', { command: 'github.copilot.finishDeviceFlow', arguments: [] }))
  } catch (e) {
    set({ code: null })
    throw e
  }
}

/** Only here: other editors on this computer stay signed in. */
export async function signOut(): Promise<void> {
  await (await connect()).request('signOut', {})
  set({ user: null, problem: null })
  useChoice.setState({ copilot: false })
}

export async function copilotModels(): Promise<{ id: string; name: string }[]> {
  const list = await (await ready()).request<{ id: string; modelName: string; scopes?: string[] }[]>('copilot/models', {})
  return (list ?? []).filter((m) => m.scopes?.includes('agent-panel')).map((m) => ({ id: m.id, name: m.modelName }))
}

interface Quota { percentRemaining: number; unlimited: boolean; entitlement: number }
/** Without a limit, it is unlimited. */
export interface Limits { resets: string | null; usage: { id: string; label: string; used: number; limit?: number }[] }

export async function copilotLimits(): Promise<Limits> {
  type Answer = { chat?: Quota; completions?: Quota; premiumInteractions?: Quota; resetDateUtc?: string; tokenBasedBillingEnabled?: boolean }
  const all = await (await ready()).request<Answer>('checkQuota', {})
  if (!all) throw new Error('It gave no answer.')
  const usage: Limits['usage'] = []
  const add = (id: string, label: string, q?: Quota) => {
    if (q?.unlimited) usage.push({ id, label, used: 0 })
    else if (q && q.entitlement > 0) usage.push({ id, label, used: q.entitlement * (1 - q.percentRemaining / 100), limit: q.entitlement })
  }
  add('premium', all.tokenBasedBillingEnabled ? 'Credits' : 'Premium requests', all.premiumInteractions)
  add('chat', 'Chat', all.chat)
  add('completions', 'Completions', all.completions)
  const resets = all.resetDateUtc ? new Date(all.resetDateUtc).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }) : null
  return { resets, usage }
}

function hear(method: string, params: unknown): void {
  if (method === '$/progress') {
    const { token, value } = params as { token: string; value: Progress }
    const talk = talks.get(token)
    if (value.conversationId && talk) byConversation.set(value.conversationId, talk)
    talk?.progress(value)
  } else if (method === 'didChangeStatus') {
    const { kind, message } = params as { kind: string; message?: string }
    // That nobody is signed in shows anyway.
    if (useCopilot.getState().user) set({ problem: kind === 'Normal' ? null : (message ?? null) })
  }
}

async function answer(method: string, params: unknown): Promise<unknown> {
  switch (method) {
    case 'window/showDocument': {
      const { uri } = params as { uri: string }
      const success = uri.startsWith('https://github.com/')
      if (success) window.open(uri)
      return { success }
    }
    case 'window/showMessageRequest':
      toast('GitHub Copilot', { description: (params as { message: string }).message })
      return null
    case 'workspace/configuration':
      return (params as { items: unknown[] }).items.map(() => null)
    case 'conversation/invokeClientTool': {
      const call = params as ToolCall
      const { text, failed } = (await byConversation.get(call.conversationId)?.tool(call)) ?? { text: 'Stopped.', failed: true }
      return [{ status: failed ? 'error' : 'success', content: [{ value: text }] }, null]
    }
    // Only for tools of its own, which are off. Meicode asks for the ones it runs.
    case 'conversation/invokeClientToolConfirmation':
      return [{ result: 'dismiss' }, null]
  }
  return null
}

// Chat

export interface Progress {
  kind: 'begin' | 'report' | 'end'
  conversationId?: string
  reply?: string
  editAgentRounds?: { reply?: string }[]
  contextSize?: { totalUsedTokens?: number; totalTokenLimit?: number }
  /** Of the whole question, once at its end. */
  tokenUsage?: { promptTokens?: number; completionTokens?: number }
  error?: { message?: string }
}
export interface ToolCall { name: string; input: unknown; conversationId: string; toolCallId: string }
export interface Talk {
  progress(value: Progress): void
  tool(call: ToolCall): Promise<{ text: string; failed: boolean }>
}
export interface CopilotTool { name: string; description: string; inputSchema: object }
export interface Question { model: string; turns: { request: unknown; response?: string }[]; tools: CopilotTool[] }
/** Rejects if it fails. `cancel` stops it. */
export type Converse = (question: Question, talk: Talk) => { done: Promise<void>; cancel(): void }

const talks = new Map<string, Talk>()
const byConversation = new Map<string, Talk>()

export const converse: Converse = ({ model, turns, tools }, talk) => {
  const token = crypto.randomUUID()
  let stopped = false
  const run = async () => {
    const rpc = await ready()
    if (tools.length > 0) {
      const all = await rpc.request<{ name: string }[]>('conversation/registerTools', { tools })
      const own = new Set(tools.map((t) => t.name))
      // Its own tools would read and change files without Meicode's questions and checkpoints.
      await rpc.request('conversation/updateToolsStatus', {
        chatModeKind: 'Agent',
        tools: (all ?? []).map(({ name }) => ({ name, status: own.has(name) ? 'enabled' : 'disabled' }))
      })
    }
    if (stopped) return
    talks.set(token, talk)
    const made = await rpc.request<{ conversationId: string }>('conversation/create', {
      workDoneToken: token,
      turns,
      capabilities: { skills: [], allSkills: false },
      source: 'panel',
      chatMode: tools.length > 0 ? 'Agent' : 'Ask',
      modelInfo: { id: model },
      needToolCallConfirmation: true,
      computeSuggestions: false
    })
    // Every question brings the whole chat along, so nothing has to stay there.
    if (made) void rpc.request('conversation/destroy', { conversationId: made.conversationId }).catch(() => {})
  }
  const done = run().finally(() => {
    talks.delete(token)
    for (const [id, one] of byConversation) if (one === talk) byConversation.delete(id)
  })
  return {
    done,
    cancel() {
      stopped = true
      open?.notify('window/workDoneProgress/cancel', { token })
    }
  }
}

// Completions

/** The documents it has been told about. */
const known = new Set<string>()
const completing = () => {
  const { completions, completionsOn } = useChoice.getState()
  return completionsOn && completions?.provider === 'copilot'
}
const uriOf = (doc: string) => toUri(root!, doc)

/** It learns of open files only while it completes in them. */
function sync(): void {
  if (!open || root === null) return
  if (completing()) for (const d of docs.openDocs()) follow({ type: 'open', ...d })
  else {
    for (const doc of known) open.notify('textDocument/didClose', { textDocument: { uri: uriOf(doc) } })
    known.clear()
  }
}

function follow({ type, doc, model, changes }: DocEvent): void {
  if (!open || root === null) return
  const uri = uriOf(doc)
  const version = model.getVersionId()
  if (type === 'open') {
    if (!completing() || !completable(doc) || known.has(doc)) return
    known.add(doc)
    open.notify('textDocument/didOpen', {
      textDocument: { uri, languageId: lspLanguage(languageForPath(doc)), version, text: model.getValue(LF) }
    })
  } else if (!known.has(doc)) return
  else if (type === 'change') {
    const contentChanges = changes!.map((c) => ({ range: fromRange(c.range), text: c.text.replaceAll('\r\n', '\n') }))
    open.notify('textDocument/didChange', { textDocument: { uri, version }, contentChanges })
  } else if (type === 'close') {
    known.delete(doc)
    open.notify('textDocument/didClose', { textDocument: { uri } })
  }
}

type Command = { command: string; arguments?: unknown[] }
export type CopilotItem = languages.InlineCompletion & { range: IRange; accepted?: Command }

export async function copilotCompletions(doc: string, model: editor.ITextModel, position: Position, token: CancellationToken): Promise<CopilotItem[]> {
  const rpc = await ready()
  if (token.isCancellationRequested || model.isDisposed() || !known.has(doc)) return []
  const { tabSize, insertSpaces } = model.getOptions()
  const found = await rpc.request<{ items?: { insertText: string; range: Range; command?: Command }[] }>(
    'textDocument/inlineCompletion',
    {
      textDocument: { uri: uriOf(doc), version: model.getVersionId() },
      position: { line: position.lineNumber - 1, character: position.column - 1 },
      context: { triggerKind: 2 },
      formattingOptions: { tabSize, insertSpaces }
    },
    token
  )
  return (found?.items ?? []).map(({ insertText, range, command }) => ({ insertText, range: toRange(range), accepted: command }))
}

/** GitHub asks editors to say what was shown and taken. */
export const shown = (item: CopilotItem): void =>
  open?.notify('textDocument/didShowCompletion', { item: { insertText: item.insertText, range: fromRange(item.range), command: item.accepted } })
export const taken = (item: CopilotItem): void => {
  if (item.accepted) void open?.request('workspace/executeCommand', item.accepted).catch(() => {})
}

export const failed = (title: string) => (e: unknown) => void toast(title, { description: errorText(e) })
