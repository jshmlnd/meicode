// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { SERVERS } from '../../shared/servers'
import { Client } from './client'
import { useProblems, allProblems } from './problems'

vi.mock('../monaco/setup', async () => {
  const monaco = await import('monaco-editor/editor/editor.api')
  return { monaco, setupMonaco: async () => monaco }
})
const { monaco } = await import('../monaco/setup')
const { getModel, release, renameDocs, save, openDocs } = await import('../editor/models')

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let sent: any[] = []
let files: Record<string, string> = {}
const applyEdit = vi.fn(async () => true)
const shown: string[] = []
const logged: string[] = []
let client: Client

beforeEach(() => {
  vi.useFakeTimers()
  sent = []
  shown.length = logged.length = 0
  files = { 'a.ts': 'const a = 1\nconst b = 2\n', 'b.ts': 'b', 'n.md': '# n' }
  window.meicode = {
    fs: {
      read: async (p: string) => ({ kind: 'text', text: files[p], eol: '\n', bom: false, stamp: '1' }),
      write: async () => ({ stamp: '2' })
    },
    notes: { read: async () => ({ kind: 'text', text: 'private', eol: '\n', bom: false, stamp: '1' }) },
    settings: { readRaw: async () => '{}' }
  } as never
})
afterEach(() => {
  client.dispose()
  openDocs().forEach((d) => release(d.doc))
  vi.useRealTimers()
})

const make = (id = 'typescript') => {
  client = new Client(SERVERS.find((s) => s.id === id)!, 'E:\\r', {
    send: (m) => sent.push(m), applyEdit, showMessage: (t) => shown.push(t), log: (t) => logged.push(t)
  })
  return client
}
const last = (method: string) => sent.findLast((m) => m.method === method)
const methods = () => sent.map((m) => m.method ?? 'answer')
const reply = async (method: string, result: unknown) => {
  client.receive({ jsonrpc: '2.0', id: last(method).id, result })
  await vi.advanceTimersByTimeAsync(0)
}
const ready = (capabilities: object = { textDocumentSync: 2 }) => reply('initialize', { capabilities })
const text = async (doc: string) => (await getModel(doc)) as import('monaco-editor').editor.ITextModel
const type = (m: import('monaco-editor').editor.ITextModel, value: string, line = 1, column = 1) =>
  m.pushEditOperations([], [{ range: new monaco.Range(line, column, line, column), text: value }], () => null)
const problem = (message: string, line = 0) => ({
  range: { start: { line, character: 0 }, end: { line, character: 3 } }, message, severity: 1, source: 'ts', code: 5
})
const markers = (m: import('monaco-editor').editor.ITextModel) =>
  monaco.editor.getModelMarkers({ resource: m.uri }).map((k) => `${k.startLineNumber}:${k.startColumn} ${k.message}`)

test('starts once, and tells about documents after it is ready', async () => {
  const m = await text('a.ts')
  await text(':note/1')
  await text('n.md')
  make()
  expect(methods()).toEqual(['initialize'])
  expect(last('initialize').params).toMatchObject({ rootUri: 'file:///E:/r', workspaceFolders: [{ uri: 'file:///E:/r', name: 'r' }] })
  type(m, 'x')
  expect(methods()).toEqual(['initialize'])
  await ready()
  expect(methods()).toEqual(['initialize', 'initialized', 'workspace/didChangeConfiguration', 'textDocument/didOpen'])
  expect(last('textDocument/didOpen').params.textDocument).toEqual({
    uri: 'file:///E:/r/a.ts', languageId: 'typescript', version: m.getVersionId(), text: 'xconst a = 1\nconst b = 2\n'
  })
  expect(client.handles('n.md') || client.handles(':note/1') || client.handles(':settings')).toBe(false)
})

test('follows changes, saves, renames and closing', async () => {
  make()
  await ready()
  const m = await text('a.ts')
  m.pushEditOperations([], [
    { range: new monaco.Range(1, 7, 1, 8), text: 'x\r\ny' }, { range: new monaco.Range(2, 1, 2, 1), text: '//' }
  ], () => null)
  const change = last('textDocument/didChange').params
  expect(change.textDocument).toEqual({ uri: 'file:///E:/r/a.ts', version: m.getVersionId() })
  // From the end, so each one's place is still right.
  expect(change.contentChanges).toEqual([
    { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } }, text: '//' },
    { range: { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } }, text: 'x\ny' }
  ])
  await save('a.ts')
  expect(last('textDocument/didSave').params).toEqual({ textDocument: { uri: 'file:///E:/r/a.ts' } })
  renameDocs('a.ts', 'b.ts')
  expect(methods().slice(-2)).toEqual(['textDocument/didClose', 'textDocument/didOpen'])
  expect(last('textDocument/didOpen').params.textDocument.uri).toBe('file:///E:/r/b.ts')
  renameDocs('b.ts', 'b.md')
  expect(methods().at(-1)).toBe('textDocument/didClose')
  renameDocs('b.md', 'c.tsx')
  expect(last('textDocument/didOpen').params.textDocument.languageId).toBe('typescriptreact')
  release('c.tsx')
  expect(methods().at(-1)).toBe('textDocument/didClose')
})

test.each([[{ textDocumentSync: { openClose: true, change: 1 } }, 1], [{ textDocumentSync: 1 }, 1], [{ textDocumentSync: 0 }, 0], [{}, 0]])(
  'a server that takes %j',
  async (capabilities, n) => {
    make()
    await ready(capabilities)
    const m = await text('a.ts')
    type(m, 'x')
    const changes = sent.filter((x) => x.method === 'textDocument/didChange')
    expect(changes.length).toBe(n)
    if (n) expect(changes[0].params.contentChanges).toEqual([{ text: 'xconst a = 1\nconst b = 2\n' }])
  }
)

test('pushed problems: shown, kept apart per server, kept for closed files', async () => {
  make()
  await ready()
  const m = await text('a.ts')
  const push = (uri: string, diagnostics: object[]) => client.receive({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri, diagnostics } })
  push('file:///e%3A/R/A.ts', [problem('one')])
  push('file:///E:/r/b.ts', [problem('two')])
  push('file:///E:/elsewhere/x.ts', [problem('not ours')])
  expect(markers(m)).toEqual(['1:1 one'])
  expect(allProblems().map((p) => `${p.path} ${p.diagnostic.message}`)).toEqual(['a.ts one', 'b.ts two'])
  const first = client
  const other = make('eslint')
  await ready()
  other.receive({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri: 'file:///E:/r/a.ts', diagnostics: [problem('three', 1)] } })
  expect(markers(m).sort()).toEqual(['1:1 one', '2:1 three'])
  expect(markers(await text('b.ts'))).toEqual(['1:1 two'])
  other.dispose()
  expect(markers(m)).toEqual(['1:1 one'])
  first.dispose()
  expect(markers(m)).toEqual([])
  expect(useProblems.getState()).toEqual({})
})

const PULL = { textDocumentSync: 2, diagnosticProvider: { identifier: 'ts', interFileDependencies: true, workspaceDiagnostics: false } }

test('asks for problems after a pause, and drops answers for an older text', async () => {
  make()
  await ready(PULL)
  const m = await text('a.ts')
  const asked = () => sent.filter((x) => x.method === 'textDocument/diagnostic')
  expect(asked()).toEqual([])
  await vi.advanceTimersByTimeAsync(400)
  expect(asked().length).toBe(1)
  expect(asked()[0].params).toEqual({ textDocument: { uri: 'file:///E:/r/a.ts' }, identifier: 'ts' })
  type(m, 'x')
  type(m, 'y')
  await reply('textDocument/diagnostic', { kind: 'full', items: [problem('old')] })
  expect(markers(m)).toEqual([])
  await vi.advanceTimersByTimeAsync(400)
  expect(asked().length).toBe(2)
  await reply('textDocument/diagnostic', { kind: 'full', items: [problem('new')], relatedDocuments: { 'file:///E:/r/b.ts': { kind: 'full', items: [problem('related')] } } })
  expect(markers(m)).toEqual(['1:1 new'])
  expect(allProblems().length).toBe(2)
  await text('b.ts')
  await vi.advanceTimersByTimeAsync(400)
  expect(asked().length).toBe(3)
  // One file's text can change another's problems.
  await save('a.ts')
  await vi.advanceTimersByTimeAsync(400)
  expect(asked().length).toBe(5)
  client.receive({ jsonrpc: '2.0', id: 1, method: 'workspace/diagnostic/refresh' })
  await vi.advanceTimersByTimeAsync(400)
  expect(asked().length).toBe(7)
  // What was asked for goes with the document.
  release('a.ts')
  expect(allProblems().filter((p) => p.path === 'a.ts')).toEqual([])
})

test('answers what servers ask', async () => {
  make('eslint')
  await ready()
  const ask = async (method: string, params?: unknown) => {
    const n = sent.length
    client.receive({ jsonrpc: '2.0', id: `q${n}`, method, params })
    await vi.advanceTimersByTimeAsync(0)
    const { result, error } = sent.at(-1)
    return error ? error.code : result
  }
  expect(await ask('workspace/configuration', { items: [{ section: '' }, { section: 'tailwindCSS' }, {}] })).toMatchObject([{ validate: 'on' }, null, { validate: 'on' }])
  expect(await ask('workspace/workspaceFolders')).toEqual([{ uri: 'file:///E:/r', name: 'r' }])
  expect(await ask('eslint/confirmESLintExecution')).toBe(4)
  for (const m of ['eslint/noConfig', 'eslint/noLibrary', 'eslint/openDoc', 'eslint/probeFailed']) expect(await ask(m)).toEqual({})
  for (const m of ['client/registerCapability', 'client/unregisterCapability', 'window/workDoneProgress/create', 'workspace/semanticTokens/refresh', 'window/showMessageRequest']) {
    expect([m, await ask(m)]).toEqual([m, null])
  }
  expect(await ask('workspace/applyEdit', { edit: { changes: {} }, label: 'Fix' })).toEqual({ applied: true })
  expect(applyEdit).toHaveBeenCalledWith({ changes: {} })
  expect(await ask('window/showDocument', { uri: 'https://x' })).toBe(-32601)
  client.receive({ jsonrpc: '2.0', method: 'window/showMessage', params: { type: 1, message: 'bad' } })
  client.receive({ jsonrpc: '2.0', method: 'window/showMessage', params: { type: 3, message: 'info' } })
  client.receive({ jsonrpc: '2.0', method: 'window/logMessage', params: { type: 4, message: 'detail' } })
  expect([shown, logged]).toEqual([['bad'], ['ESLint: info', 'ESLint: detail']])
})

test('requests: null before it is ready, after an error, after it is gone', async () => {
  make()
  expect(await client.request('textDocument/hover', {})).toBeNull()
  await ready()
  const a = client.request('textDocument/hover', {})
  client.receive({ jsonrpc: '2.0', id: last('textDocument/hover').id, error: { code: 1, message: 'broken' } })
  expect(await a).toBeNull()
  expect(logged).toEqual(['TypeScript: textDocument/hover failed. broken'])
  const b = client.request('textDocument/hover', {})
  client.dispose()
  expect(await b).toBeNull()
})

test('tells about files changed outside', async () => {
  make()
  client.filesChanged([{ type: 'add', path: 'x.ts' }])
  await ready()
  client.filesChanged([
    { type: 'add', path: 'x.ts' }, { type: 'change', path: 'y.ts' }, { type: 'unlink', path: 'z.ts' },
    { type: 'change', path: '' }, { type: 'change', path: '.git' }, { type: 'add', path: 'node_modules/a/b.js' }, { type: 'add', path: 'p/node_modules/a' }
  ])
  expect(last('workspace/didChangeWatchedFiles').params.changes).toEqual([
    { uri: 'file:///E:/r/x.ts', type: 1 }, { uri: 'file:///E:/r/y.ts', type: 2 }, { uri: 'file:///E:/r/z.ts', type: 3 }
  ])
  expect(sent.filter((m) => m.method === 'workspace/didChangeWatchedFiles').length).toBe(1)
})

test('problems that are none do not get in', async () => {
  make()
  await ready()
  const m = await text('a.ts')
  const push = (diagnostics: unknown) => client.receive({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri: 'file:///E:/r/a.ts', diagnostics } })
  const at = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
  for (const bad of ['x', null, undefined, 5, {}, [null], [5], [{ message: 'x' }], [{ range: {}, message: 'x' }], [{ range: at }], [{ range: at, message: 5 }], [{ range: { ...at, end: { line: 'a', character: 0 } }, message: 'x' }]]) {
    push(bad)
    expect(allProblems()).toEqual([])
  }
  push([null, { range: at, message: 'good', severity: 'high', source: {}, code: {} }])
  expect(markers(m)).toEqual(['1:1 good'])
  expect(allProblems()[0]!.diagnostic).toEqual({ range: at, message: 'good' })
})

test('only files of the folder are read for a schema', async () => {
  make('json')
  await ready()
  files['s.json'] = '{"type":"object"}'
  const ask = async (uri: string) => {
    client.receive({ jsonrpc: '2.0', id: 'c', method: 'vscode/content', params: [uri] })
    await vi.advanceTimersByTimeAsync(0)
    return sent.at(-1).result
  }
  expect(await ask('file:///E:/r/s.json')).toBe('{"type":"object"}')
  // Without a word about it, and without a look.
  for (const uri of ['file://127.0.0.1/C$/x.json', 'https://x.test/s.json', 'file:///C:/x.json']) expect(await ask(uri)).toBe('{}')
})
