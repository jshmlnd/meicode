import type { CancellationToken, editor, IDisposable, IPosition, languages, Position } from 'monaco-editor/editor/editor.api'
import type {
  CodeAction, Command, CompletionItem, CompletionList, Hover, Location, LocationLink, PrepareRenameResult, SignatureHelp, TextEdit, WorkspaceEdit
} from 'vscode-languageserver-protocol'
import { docFor, openDocs } from '../editor/models'
import { monaco } from '../monaco/setup'
import { useStore } from '../store'
import type { Client } from './client'
import { fromRange, toCompletion, toHover, toRange, toSignatureHelp } from './convert'
import { applyWorkspaceEdit, duringCommand, versionsNow } from './edits'
import { useProblems } from './problems'

const PATIENCE = 3000
const ACTION = 'meicode.lsp.action'
const COMMAND = 'meicode.lsp.command'
/** Commands of VS Code that Monaco has too. */
const LOCAL = ['editor.action.triggerSuggest', 'editor.action.triggerParameterHints']

const asPosition = (p: IPosition) => ({ line: p.lineNumber - 1, character: p.column - 1 })
const options = <T extends object>(provider: boolean | T | undefined): Partial<T> => (typeof provider === 'object' ? provider : {})

const isCommand = (a: CodeAction | Command): a is Command => typeof a.command === 'string'
const runs = (client: Client, command: string) => !!client.capabilities?.executeCommandProvider?.commands.includes(command)

/** The CSS server leaves applying its fixes to the editor. */
function cssEdit(a: Command): WorkspaceEdit | null {
  if (a.command !== '_css.applyCodeAction') return null
  const [uri, , edits] = a.arguments as [string, number, TextEdit[]]
  return { changes: { [uri]: edits } }
}

async function runCommand(client: Client, { command, arguments: args }: Command): Promise<void> {
  if (runs(client, command)) await client.request('workspace/executeCommand', { command, arguments: args })
}

/** `versions`: what the fix was made for. */
export async function runAction(
  client: Client,
  action: CodeAction | Command,
  versions: Map<string, number>,
  apply = applyWorkspaceEdit
): Promise<void> {
  if (isCommand(action)) {
    const edit = cssEdit(action)
    if (edit) await apply(edit, versions)
    else await duringCommand(versions, () => runCommand(client, action))
    return
  }
  const resolves = options(client.capabilities?.codeActionProvider).resolveProvider
  const full = !action.edit && resolves ? ((await client.request<CodeAction>('codeAction/resolve', action)) ?? action) : action
  if (full.edit && !(await apply(full.edit, versions))) return
  const { command } = full
  if (command) await duringCommand(full.edit ? versionsNow() : versions, () => runCommand(client, command))
}

/** What Monaco asks this server for. */
export function providersOf(client: Client, apply = applyWorkspaceEdit) {
  const c = client.capabilities!
  /** The document a model shows, if it is this server's business. */
  const docOf = (model: editor.ITextModel) => {
    const doc = docFor(model.uri)
    return doc !== undefined && client.handles(doc) ? doc : null
  }
  async function ask<T>(method: string, model: editor.ITextModel, params: object, token: CancellationToken): Promise<T | null> {
    const doc = docOf(model)
    if (doc === null) return null
    const late = new Promise<null>((r) => setTimeout(() => r(null), PATIENCE))
    return Promise.race([client.request<T>(method, { textDocument: { uri: client.uri(doc) }, ...params }, token), late])
  }
  const at = (p: Position) => ({ position: asPosition(p) })

  const raw = new WeakMap<languages.CompletionItem, { item: CompletionItem; list: CompletionList }>()
  const completion: languages.CompletionItemProvider | undefined = c.completionProvider && {
    triggerCharacters: c.completionProvider.triggerCharacters,
    async provideCompletionItems(model, position, context, token) {
      const answer = await ask<CompletionList | CompletionItem[]>('textDocument/completion', model, {
        ...at(position), context: { triggerKind: context.triggerKind + 1, ...(context.triggerCharacter && { triggerCharacter: context.triggerCharacter }) }
      }, token)
      if (!answer) return { suggestions: [] }
      const list = Array.isArray(answer) ? { isIncomplete: false, items: answer } : answer
      const { startColumn, endColumn } = model.getWordUntilPosition(position)
      const word = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn, endColumn }
      const suggestions = list.items.map((item) => {
        const suggestion = toCompletion(item, list, word)
        if (item.command && (LOCAL.includes(item.command.command) || runs(client, item.command.command))) {
          const { title, command, arguments: args } = item.command
          suggestion.command = LOCAL.includes(command) ? { id: command, title } : { id: COMMAND, title, arguments: [client, { title, command, arguments: args }] }
        }
        raw.set(suggestion, { item, list })
        return suggestion
      })
      return { suggestions, incomplete: list.isIncomplete }
    },
    resolveCompletionItem: c.completionProvider.resolveProvider
      ? async (suggestion, token) => {
          const { item, list } = raw.get(suggestion) ?? {}
          if (!item || !list) return suggestion
          const data = item.data ?? list.itemDefaults?.data
          const full = await client.request<CompletionItem>('completionItem/resolve', { ...item, ...(data !== undefined && { data }) }, token)
          if (!full) return suggestion
          // Only what is loaded late; the rest must stay what was chosen.
          const { detail, documentation, additionalTextEdits } = toCompletion(full, list, suggestion.range as never)
          return Object.assign(suggestion, detail && { detail }, documentation && { documentation }, additionalTextEdits && { additionalTextEdits })
        }
      : undefined
  }

  const hover: languages.HoverProvider | undefined = c.hoverProvider
    ? { provideHover: async (model, position, token) => toHover(await ask<Hover>('textDocument/hover', model, at(position), token)) }
    : undefined

  const signature: languages.SignatureHelpProvider | undefined = c.signatureHelpProvider && {
    signatureHelpTriggerCharacters: c.signatureHelpProvider.triggerCharacters,
    signatureHelpRetriggerCharacters: c.signatureHelpProvider.retriggerCharacters,
    async provideSignatureHelp(model, position, token, { triggerKind, triggerCharacter, isRetrigger }) {
      const value = toSignatureHelp(
        await ask<SignatureHelp>('textDocument/signatureHelp', model, { ...at(position), context: { triggerKind, triggerCharacter, isRetrigger } }, token)
      )
      return value && { value, dispose() {} }
    }
  }

  const toLocation = (l: Location | LocationLink): languages.Location => {
    const [uri, range] = 'targetUri' in l ? [l.targetUri, l.targetSelectionRange] : [l.uri, l.range]
    const path = client.path(uri)
    const open = path === null ? undefined : openDocs().find((d) => d.doc === path)
    return { uri: open?.model.uri ?? monaco.Uri.parse(uri), range: toRange(range) }
  }
  const definition: languages.DefinitionProvider | undefined = c.definitionProvider
    ? {
        async provideDefinition(model, position, token) {
          const found = await ask<Location | (Location | LocationLink)[]>('textDocument/definition', model, at(position), token)
          return found && (Array.isArray(found) ? found : [found]).map(toLocation)
        }
      }
    : undefined

  const codeAction: languages.CodeActionProvider | undefined = c.codeActionProvider
    ? {
        async provideCodeActions(model, range, context, token) {
          const doc = docOf(model)
          if (doc === null) return null
          const problems = useProblems.getState()[client.info.id]?.[doc] ?? []
          const diagnostics = problems.filter((d) => monaco.Range.areIntersectingOrTouching(toRange(d.range), range))
          const versions = versionsNow()
          const found = await ask<(CodeAction | Command)[]>('textDocument/codeAction', model, {
            range: fromRange(range), context: { diagnostics, ...(context.only && { only: [context.only] }), triggerKind: context.trigger }
          }, token)
          const usable = (found ?? []).filter((a) => {
            if (isCommand(a)) return !!cssEdit(a) || runs(client, a.command)
            return a.edit || a.disabled || (a.command ? runs(client, a.command.command) : options(c.codeActionProvider).resolveProvider)
          })
          const actions = usable.map((a): languages.CodeAction => ({
            title: a.title,
            kind: isCommand(a) ? 'quickfix' : a.kind,
            isPreferred: isCommand(a) ? undefined : a.isPreferred,
            disabled: isCommand(a) ? undefined : a.disabled?.reason,
            command: { id: ACTION, title: a.title, arguments: [client, a, versions] }
          }))
          return { actions, dispose() {} }
        }
      }
    : undefined

  const CANNOT = 'This cannot be renamed.'
  const rename: languages.RenameProvider | undefined = c.renameProvider
    ? {
        async provideRenameEdits(model, position, newName, token) {
          const versions = versionsNow()
          // Not in a hurry: it may have to look through the whole project.
          const doc = docOf(model)
          const edit = doc && (await client.request<WorkspaceEdit>('textDocument/rename', { textDocument: { uri: client.uri(doc) }, ...at(position), newName }, token))
          if (!edit) return { edits: [], rejectReason: CANNOT }
          // Done here: Monaco knows only the open files.
          await apply(edit, versions, model.getWordAtPosition(position)?.word)
          return { edits: [] }
        },
        resolveRenameLocation: options(c.renameProvider).prepareProvider
          ? async (model, position, token) => {
              const word = model.getWordAtPosition(position)
              const { lineNumber } = position
              const range = {
                startLineNumber: lineNumber, endLineNumber: lineNumber, startColumn: word?.startColumn ?? position.column, endColumn: word?.endColumn ?? position.column
              }
              const found = await ask<PrepareRenameResult>('textDocument/prepareRename', model, at(position), token)
              if (!found) return { range, text: word?.word ?? '', rejectReason: CANNOT }
              if ('defaultBehavior' in found) return { range, text: word?.word ?? '' }
              if ('placeholder' in found) return { range: toRange(found.range), text: found.placeholder }
              return { range: toRange(found), text: model.getValueInRange(toRange(found)) }
            }
          : undefined
      }
    : undefined

  return { completion, hover, signature, definition, codeAction, rename }
}

/** Until the server ends. */
export function registerFor(client: Client): IDisposable {
  const { languages: api } = monaco
  const p = providersOf(client)
  const ids = client.info.languages
  const all = [
    p.completion && api.registerCompletionItemProvider(ids, p.completion),
    p.hover && api.registerHoverProvider(ids, p.hover),
    p.signature && api.registerSignatureHelpProvider(ids, p.signature),
    p.definition && api.registerDefinitionProvider(ids, p.definition),
    p.codeAction && api.registerCodeActionProvider(ids, p.codeAction),
    p.rename && api.registerRenameProvider(ids, p.rename)
  ]
  return { dispose: () => all.forEach((d) => d?.dispose()) }
}

/** The commands of fixes and completions, once per window. */
export function registerLspCommands(): void {
  const report = (e: unknown) => useStore.getState().appendOutput('Languages', String(e))
  monaco.editor.registerCommand(ACTION, (_accessor, client: Client, action: CodeAction | Command, versions: Map<string, number>) =>
    void runAction(client, action, versions).catch(report)
  )
  monaco.editor.registerCommand(COMMAND, (_accessor, client: Client, command: Command) => void runCommand(client, command).catch(report))
}
