// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { SERVERS } from '../../shared/servers'
import fixtures from './fixtures.json'

vi.mock('../monaco/setup', async () => {
  const monaco = await import('monaco-editor/editor/editor.api')
  return { monaco, setupMonaco: async () => monaco }
})
const toasts: string[] = []
vi.mock('zjkm-ui/toaster', () => ({ toast: (t: string) => void toasts.push(t) }))
const { monaco } = await import('../monaco/setup')
const { providersOf, runAction } = await import('./providers')
const { getModel, openDocs, release } = await import('../editor/models')

let answers: Record<string, unknown>
const asked: [string, unknown][] = []
const applied: unknown[] = []
const applyEdit = vi.fn(async (e: unknown) => (applied.push(e), true))
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const client = (capabilities: object = {}): any => ({
  info: SERVERS[0], capabilities,
  handles: (doc: string) => doc.endsWith('.ts'),
  uri: (doc: string) => `file:///E:/r/${doc}`,
  path: (uri: string) => (uri.startsWith('file:///E:/r/') ? uri.slice(13) : null),
  request: async (method: string, params: unknown) => {
    asked.push([method, params])
    const a = answers[method]
    return a === 'never' ? new Promise(() => {}) : (a ?? null)
  }
})
const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) }
const pos = (line: number, column: number) => new monaco.Position(line, column)
let model: import('monaco-editor').editor.ITextModel

beforeEach(async () => {
  answers = {}
  asked.length = applied.length = toasts.length = 0
  window.meicode = { fs: { read: async () => ({ kind: 'text', text: 'const x = foo.bar\n', eol: '\n', bom: false, stamp: '1' }) } } as never
  model = (await getModel('a.ts')) as never
})
afterEach(() => {
  openDocs().forEach((d) => release(d.doc))
  vi.useRealTimers()
})

test('completions, and what is loaded for the one that is shown', async () => {
  answers = { 'textDocument/completion': fixtures.typescript.completion, 'completionItem/resolve': fixtures.typescript.resolved }
  const p = providersOf(client({ completionProvider: { triggerCharacters: ['.'], resolveProvider: true } }))
  expect(p.completion!.triggerCharacters).toEqual(['.'])
  const list = (await p.completion!.provideCompletionItems(model, pos(1, 16), { triggerKind: 1, triggerCharacter: '.' }, token))!
  expect(asked[0]).toEqual(['textDocument/completion', {
    textDocument: { uri: 'file:///E:/r/a.ts' }, position: { line: 0, character: 15 }, context: { triggerKind: 2, triggerCharacter: '.' }
  }])
  expect(list.suggestions[0]).toMatchObject({ label: 'toString', range: { startColumn: 15, endColumn: 16 } })
  const resolved = await p.completion!.resolveCompletionItem!(list.suggestions[0]!, token)
  expect(asked[1]![1]).toMatchObject({ label: 'toString', data: { name: 'toString' } })
  expect(resolved).toMatchObject({ detail: '(method) String.toString(): string', documentation: { value: 'Returns a string representation of a string.' } })
})

test('other documents are not asked about', async () => {
  window.meicode.fs.read = (async () => ({ kind: 'text', text: 'x', eol: '\n', bom: false, stamp: '1' })) as never
  const md = (await getModel('a.md')) as never
  const stray = monaco.editor.createModel('x', 'typescript')
  const p = providersOf(client({ completionProvider: {}, hoverProvider: true, definitionProvider: true }))
  for (const m of [md, stray]) {
    expect(await p.completion!.provideCompletionItems(m, pos(1, 1), { triggerKind: 0 }, token)).toEqual({ suggestions: [] })
    expect(await p.hover!.provideHover(m, pos(1, 1), token)).toBeNull()
    expect(await p.definition!.provideDefinition(m, pos(1, 1), token)).toBeNull()
  }
  expect(asked).toEqual([])
  stray.dispose()
})

test('a server offers only what it can do', () => {
  expect(Object.values(providersOf(client({}))).filter(Boolean)).toEqual([])
  expect(providersOf(client({ hoverProvider: true })).hover).toBeDefined()
})

test('one that does not answer is not waited for', async () => {
  vi.useFakeTimers()
  answers = { 'textDocument/completion': 'never', 'textDocument/hover': 'never' }
  const p = providersOf(client({ completionProvider: {}, hoverProvider: true }))
  const both = Promise.all([p.completion!.provideCompletionItems(model, pos(1, 1), { triggerKind: 0 }, token), p.hover!.provideHover(model, pos(1, 1), token)])
  await vi.advanceTimersByTimeAsync(3000)
  expect(await both).toEqual([{ suggestions: [] }, null])
})

test('definitions: here, in another file, outside', async () => {
  const at = (uri: string) => ({ uri, range: { start: { line: 2, character: 1 }, end: { line: 2, character: 4 } } })
  const p = providersOf(client({ definitionProvider: true }))
  const ask = async (a: unknown) => {
    answers = { 'textDocument/definition': a }
    const r = (await p.definition!.provideDefinition(model, pos(1, 1), token)) as { uri: { toString(): string }; range: object }[]
    return r?.map((l) => [l.uri.toString() === model.uri.toString() ? 'here' : l.uri.toString(), l.range])
  }
  const range = { startLineNumber: 3, startColumn: 2, endLineNumber: 3, endColumn: 5 }
  expect(await ask(at('file:///E:/r/a.ts'))).toEqual([['here', range]])
  expect(await ask([at('file:///E:/r/b.ts')])).toEqual([['file:///e%3A/r/b.ts', range]])
  expect(await ask([{ targetUri: 'bundled:///lib.d.ts', targetRange: at('').range, targetSelectionRange: at('').range }])).toEqual([['bundled:/lib.d.ts', range]])
  expect(await ask(null)).toBeUndefined()
})

test('fixes carry the problems they are for', async () => {
  const { useProblems } = await import('./problems')
  useProblems.setState({ typescript: { 'a.ts': fixtures.eslint.diagnostics as never } })
  answers = { 'textDocument/codeAction': fixtures.eslint.codeAction }
  const p = providersOf(client({ codeActionProvider: true, executeCommandProvider: { commands: ['eslint.applySingleFix', 'eslint.applyDisableLine', 'eslint.applyDisableFile', 'eslint.openRuleDoc'] } }))
  const r = (await p.codeAction!.provideCodeActions(model, new monaco.Range(1, 1, 1, 3), { markers: [], trigger: 1 }, token))!
  const { context } = asked[0]![1] as { context: { diagnostics: { range: { start: { line: number } } }[]; only?: string[] } }
  expect(context.diagnostics.length).toBeGreaterThan(0)
  expect(context.diagnostics.every((d) => d.range.start.line === 0)).toBe(true)
  expect(r.actions[0]).toMatchObject({ title: 'Fix this no-var problem', kind: 'quickfix', command: { id: 'meicode.lsp.action' } })
  await p.codeAction!.provideCodeActions(model, new monaco.Range(1, 1, 1, 3), { markers: [], only: 'refactor', trigger: 1 }, token)
  expect((asked[1]![1] as { context: { only: string[] } }).context.only).toEqual(['refactor'])
})

test('running a fix: loads its edit, applies it, then runs its command', async () => {
  const c = client({ codeActionProvider: { resolveProvider: true }, executeCommandProvider: { commands: ['go'] } })
  answers = { 'codeAction/resolve': { title: 'x', edit: { changes: { a: [] } }, command: { title: '', command: 'go', arguments: [1] } } }
  await runAction(c, { title: 'x', data: 5 }, new Map(), applyEdit as never)
  expect(applied).toEqual([{ changes: { a: [] } }])
  expect(asked.map(([m]) => m)).toEqual(['codeAction/resolve', 'workspace/executeCommand'])
  expect(asked[1]![1]).toEqual({ command: 'go', arguments: [1] })
  // An edit that was refused ends it.
  applyEdit.mockResolvedValueOnce(false)
  asked.length = 0
  await runAction(c, { title: 'x', edit: {}, command: { title: '', command: 'go' } }, new Map(), applyEdit as never)
  expect(asked).toEqual([])
})

test('fixes without a server command behind them', async () => {
  answers = { 'textDocument/codeAction': [...fixtures.css.codeAction, ...fixtures.json.codeAction] }
  const c = client({ codeActionProvider: true })
  const p = providersOf(c)
  const r = (await p.codeAction!.provideCodeActions(model, new monaco.Range(1, 1, 1, 3), { markers: [], trigger: 1 }, token))!
  // CSS leaves applying to the editor; what nobody can run is not offered.
  expect(r.actions.map((a) => a.title)).toContain("Rename to 'color'")
  expect(r.actions.map((a) => a.title)).not.toContain('Sort JSON')
  await runAction(c, fixtures.css.codeAction[0] as never, new Map(), applyEdit as never)
  expect(applied).toEqual([{ changes: { 'file:///E:/r/s.css': [{ range: { start: { line: 0, character: 7 }, end: { line: 0, character: 11 } }, newText: 'color' }] } }])
  expect(asked.map(([m]) => m)).toEqual(['textDocument/codeAction'])
})

test('renaming asks first whether it can', async () => {
  const p = providersOf(client({ renameProvider: { prepareProvider: true } }), applyEdit as never)
  answers = { 'textDocument/prepareRename': null }
  expect(await p.rename!.resolveRenameLocation!(model, pos(1, 8), token)).toMatchObject({ rejectReason: 'This cannot be renamed.' })
  answers = { 'textDocument/prepareRename': { range: { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } }, placeholder: 'x' } }
  expect(await p.rename!.resolveRenameLocation!(model, pos(1, 8), token)).toEqual({ range: { startLineNumber: 1, startColumn: 7, endLineNumber: 1, endColumn: 8 }, text: 'x' })
  answers = { 'textDocument/prepareRename': { defaultBehavior: true } }
  expect(await p.rename!.resolveRenameLocation!(model, pos(1, 8), token)).toMatchObject({ text: 'x' })
  answers = { 'textDocument/rename': { changes: {} } }
  expect(await p.rename!.provideRenameEdits(model, pos(1, 8), 'y', token)).toEqual({ edits: [] })
  expect(applied.length).toBe(1)
  answers = {}
  expect(await p.rename!.provideRenameEdits(model, pos(1, 8), 'y', token)).toEqual({ edits: [], rejectReason: 'This cannot be renamed.' })
})

test('renaming says what it replaces, and a command is judged by when its fix was made', async () => {
  const p = providersOf(client({ renameProvider: true }), applyEdit as never)
  answers = { 'textDocument/rename': { changes: {} } }
  await p.rename!.provideRenameEdits(model, pos(1, 8), 'y', token)
  expect(applyEdit.mock.lastCall![2 as never]).toBe('x')

  const { versionsFor } = await import('./edits')
  const versions = new Map([['a.ts', 1]])
  const c = client({ executeCommandProvider: { commands: ['go'] } })
  let during: unknown
  c.request = async () => void (during = versionsFor())
  await runAction(c, { title: 'x', command: { title: '', command: 'go' } }, versions, applyEdit as never)
  expect(during).toBe(versions)
  expect(versionsFor()).toEqual(new Map([['a.ts', model.getVersionId()]]))
})
