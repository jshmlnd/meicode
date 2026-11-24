import {
  APICallError, convertToModelMessages, type FileUIPart, isToolUIPart, type LanguageModelUsage, readUIMessageStream, RetryError,
  stepCountIs, streamText, type TextUIPart, type UIMessage
} from 'ai'
import { create } from 'zustand'
import { errorText } from '../errors'
import { languageModel, type ModelRef, useChoice } from './models'
import { systemPrompt } from './prompt'
import { agentTools, type Asked } from './tools'

const MAX_STEPS = 100
const MAX_TEXT = 200_000
const MAX_FILE = 10_000_000

export type AgentMessage = UIMessage<{ usage?: LanguageModelUsage }>

interface Chat {
  messages: AgentMessage[]
  running: boolean
  status: string | null
  error: string | null
  /** What tool calls wait for, by call id. */
  asked: Record<string, Asked>
  /** By the id of the message that started the run. */
  checkpoints: Record<string, string>
}

const EMPTY: Chat = { messages: [], running: false, status: null, error: null, asked: {}, checkpoints: {} }
export const useAgent = create<Chat>()(() => EMPTY)
const { getState: get, setState: set } = useAgent

/** The run that may still change the chat. */
let current: AbortController | null = null
const waiting = new Map<string, (reply: string) => void>()

function ask(callId: string, asked: Asked, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const settle = () => {
      waiting.delete(callId)
      signal.removeEventListener('abort', onAbort)
      const { [callId]: _, ...rest } = get().asked
      set({ asked: rest })
    }
    const onAbort = () => {
      settle()
      reject(new Error('Stopped.'))
    }
    if (signal.aborted) return reject(new Error('Stopped.'))
    signal.addEventListener('abort', onAbort)
    waiting.set(callId, (reply) => {
      settle()
      resolve(reply)
    })
    set({ asked: { ...get().asked, [callId]: asked } })
  })
}

export const answer = (callId: string, reply: string): void => waiting.get(callId)?.(reply)
export const stop = (): void => current?.abort()

export function newChat(): void {
  stop()
  current = null
  set(EMPTY, true)
}

/** Resolves once the run has started; rejects, with nothing sent, if it cannot. */
export async function send(text: string, files: FileUIPart[]): Promise<void> {
  if (get().running) throw new Error('The agent is still working.')
  const model = useChoice.getState().agent
  if (!model) throw new Error('Pick a model first.')
  const run = (current = new AbortController())
  set({ running: true, error: null, status: 'Saving a checkpoint…' })
  try {
    const parts = [...(text ? [{ type: 'text' as const, text }] : []), ...files.map(attachment)]
    const checkpoint = await window.meicode.agent.begin()
    run.signal.throwIfAborted()
    const message: AgentMessage = { id: crypto.randomUUID(), role: 'user', parts }
    set({
      messages: [...get().messages, message],
      checkpoints: { ...get().checkpoints, [message.id]: checkpoint },
      status: 'Working…'
    })
    void work(run, model, checkpoint)
  } catch (e) {
    if (current === run) set({ running: false, status: null })
    throw run.signal.aborted ? new Error('Stopped.') : new Error(errorText(e))
  }
}

async function work(run: AbortController, model: ModelRef, checkpoint: string): Promise<void> {
  const history = get().messages
  const own = () => current === run
  let error: string | null = null
  try {
    const { skills, workspace } = window.meicode
    const all = await skills.list()
    const alwaysOn = await Promise.all(
      all.filter((s) => s.alwaysOn).map(async ({ name }) => ({ name, text: (await skills.load(name)).text }))
    )
    const root = (await workspace.root()) ?? ''
    const chosen = await languageModel(model)
    run.signal.throwIfAborted()
    const result = streamText({
      model: chosen,
      system: systemPrompt({ root, skills: all, alwaysOn }),
      messages: await convertToModelMessages(history, { ignoreIncompleteToolCalls: true }),
      tools: agentTools(checkpoint, ask),
      stopWhen: stepCountIs(MAX_STEPS),
      abortSignal: run.signal,
      providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
      onError: (e) => void (error = describe(e.error))
    })
    const stream = result.toUIMessageStream<AgentMessage>({
      generateMessageId: () => crypto.randomUUID(),
      messageMetadata: ({ part }) => (part.type === 'finish-step' ? { usage: part.usage } : undefined),
      onError: describe
    })
    for await (const message of readUIMessageStream<AgentMessage>({ stream })) {
      if (own()) set({ messages: [...history, message] })
    }
    if (!error && !run.signal.aborted) error = await ending(result)
  } catch (e) {
    error ??= describe(e)
  }
  if (!own()) return
  set({
    messages: get().messages.filter(hasContent).map(closeCalls),
    running: false,
    status: null,
    error: run.signal.aborted ? null : error
  })
}

async function ending(result: { finishReason: PromiseLike<string>; steps: PromiseLike<unknown[]> }): Promise<string | null> {
  const reason = await result.finishReason
  if (reason === 'length') return 'The answer was cut off at the length limit of the model.'
  const ranOut = reason === 'tool-calls' && (await result.steps).length >= MAX_STEPS
  return ranOut ? `Stopped after ${MAX_STEPS} steps. Send "continue" to go on.` : null
}

const hasContent = (m: AgentMessage) => m.parts.some((p) => (p.type === 'text' ? p.text !== '' : p.type === 'file' || isToolUIPart(p)))

/** A call without a result would make the next request invalid. */
const closeCalls = (m: AgentMessage): AgentMessage => ({
  ...m,
  parts: m.parts.map((p) =>
    isToolUIPart(p) && (p.state === 'input-available' || p.state === 'input-streaming')
      ? ({ ...p, state: 'output-error', input: p.input ?? {}, errorText: 'Stopped.' } as AgentMessage['parts'][number])
      : p
  )
})

function describe(e: unknown): string {
  const cause = RetryError.isInstance(e) ? e.lastError : e
  if (APICallError.isInstance(cause) && cause.statusCode) return `${cause.message} (${cause.statusCode})`
  return cause instanceof Error ? errorText(cause) : String(cause)
}

function attachment(file: FileUIPart): FileUIPart | TextUIPart {
  const name = file.filename ?? 'file'
  const data = file.url.slice(file.url.indexOf(',') + 1)
  const size = file.url.startsWith('data:') ? (data.length * 3) / 4 - (/=*$/.exec(data)?.[0].length ?? 0) : Infinity
  if (size > MAX_FILE) throw new Error(`${name} could not be attached: it is larger than 10 MB.`)
  if ((file.mediaType.startsWith('image/') && file.mediaType !== 'image/svg+xml') || file.mediaType === 'application/pdf') return file
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = '\0'
  }
  if (text.includes('\0')) throw new Error(`${name} could not be attached: only text, images and PDF files can.`)
  if (bytes.length > MAX_TEXT) throw new Error(`${name} could not be attached: text files can have 200 KB at most.`)
  return { type: 'text', text: `<file name="${name}">\n${text}\n</file>` }
}
