// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../main/settings'
import { useStore } from '../store'

vi.mock('../monaco/setup', async () => {
  const monaco = await import('monaco-editor/editor/editor.api')
  return { monaco, setupMonaco: async () => monaco }
})
const toasts: string[] = []
vi.mock('zjkm-ui/toaster', () => ({ toast: (t: string, o?: { description?: string }) => void toasts.push([t, o?.description].filter(Boolean).join(' | ')) }))
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let clients: any[] = []
vi.mock('../lsp/manager', () => ({ clientsFor: () => clients, toWorkspacePath: () => null }))
const { monaco } = await import('../monaco/setup')
const { formatActive, formatDoc } = await import('./format')
const { minimalEdits } = await import('./minimalEdits')
const { getModel, openDocs, release } = await import('./models')
const { open, saveDoc } = await import('./actions')

let program: (path: string, text: string, serverCan: boolean) => Promise<unknown>
const asked: boolean[] = []
const written: string[] = []
beforeEach(() => {
  openDocs().forEach((d) => release(d.doc))
  clients = []
  toasts.length = written.length = asked.length = 0
  program = async () => null
  useStore.setState({ settings: { ...DEFAULT_SETTINGS } })
  window.meicode = {
    fs: {
      read: async () => ({ kind: 'text', text: 'a  = 1\nb = 2\n', eol: '\r\n', bom: false, stamp: '1' }),
      write: async (_p: string, text: string) => (written.push(text), { stamp: '2' })
    },
    notes: { read: async () => ({ kind: 'text', text: 'x', eol: '\n', bom: false, stamp: '1' }), write: async () => ({ stamp: '2' }) },
    format: { with: (p: string, t: string, s: boolean) => (asked.push(s), program(p, t, s)) }
  } as never
})
const model = async (doc = 'a.ts') => (await getModel(doc)) as import('monaco-editor').editor.ITextModel
const server = (edits: unknown) => ({
  capabilities: { documentFormattingProvider: true }, uri: (d: string) => `file:///${d}`, request: vi.fn(async () => edits)
})
const EDIT = { range: { start: { line: 0, character: 1 }, end: { line: 0, character: 3 } }, newText: ' ' }

test.each([
  ['a\nb\nc', 'a\nX\nc'], ['a\nb\nc', 'a\nc'], ['a\nc', 'a\nb\nc'], ['a\nb', 'a'], ['a', 'a\nb'], ['a\n', 'a'], ['a', 'a\n'], ['', 'a\nb\n'],
  ['a\nb\n', ''], ['a\nb\nc\nd\ne', 'X\nb\nc\nY\nZ\ne'], ['a\n\n\nb', 'a\n\nb'], ['one', 'two'], ['a\nb', 'c\nd\ne'], ['\n\n', '\n']
])('from %j to %j', (before, after) => {
  for (const eol of ['\n', '\r\n']) {
    const m = monaco.editor.createModel(before.replaceAll('\n', eol), 'plaintext')
    m.pushEditOperations([], minimalEdits(before, after), () => null)
    expect(m.getValue(1)).toBe(after)
    m.dispose()
  }
})

test('only the lines that differ are touched', () => {
  const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`)
  const edits = minimalEdits(lines.join('\n'), lines.with(50, 'changed').join('\n'))
  expect(edits).toEqual([{ range: expect.objectContaining({ startLineNumber: 51, endLineNumber: 52 }), text: 'changed\n' }])
})

test('the repo formatter comes first, then the server', async () => {
  const m = await model()
  clients = [{ capabilities: {} }, server([EDIT])]
  program = async () => ({ text: 'a = program\n' })
  expect(await formatDoc('a.ts')).toBe('formatted')
  expect([m.getValue(1), asked]).toEqual(['a = program\n', [true]])
  ;(m as unknown as { undo(): void }).undo()
  expect(m.getValue(1)).toBe('a  = 1\nb = 2\n')
  program = async () => null
  expect(await formatDoc('a.ts')).toBe('formatted')
  expect(m.getValue(1)).toBe('a = 1\nb = 2\n')
  expect(clients[1].request).toHaveBeenCalledWith('textDocument/formatting', {
    textDocument: { uri: 'file:///a.ts' }, options: { tabSize: expect.any(Number), insertSpaces: true }
  })
  clients = []
  expect(await formatDoc('a.ts')).toBe('none')
  expect(asked).toEqual([true, true, false])
})

test('what does not change the text, or comes too late, changes nothing', async () => {
  const m = await model()
  program = async (_p, text) => ({ text })
  expect(await formatDoc('a.ts')).toBe('unchanged')
  program = async () => {
    m.pushEditOperations([], [{ range: new monaco.Range(1, 1, 1, 1), text: 'typed ' }], () => null)
    return { text: 'formatted\n' }
  }
  expect(await formatDoc('a.ts')).toBe('unchanged')
  expect(m.getValue(1)).toBe('typed a  = 1\nb = 2\n')
  clients = [server(null)]
  program = async () => null
  expect(await formatDoc('a.ts')).toBe('unchanged')
})

test('edits that do not fit are not applied', async () => {
  const m = await model()
  clients = [server([{ ...EDIT, range: { start: { line: 90, character: 0 }, end: { line: 91, character: 0 } } }])]
  await expect(formatDoc('a.ts')).rejects.toThrow('outside the text')
  expect(m.getValue(1)).toBe('a  = 1\nb = 2\n')
})

test('the command tells what went wrong', async () => {
  open({ kind: 'file', path: 'a.ts' })
  await model()
  await formatActive()
  program = async () => ({ missing: 'npm install -D prettier' })
  await formatActive()
  program = () => Promise.reject(new Error("Error invoking remote method 'format:with': Error: prettier: wrong at (2:1)"))
  await formatActive()
  expect(toasts).toEqual([
    'No formatter for this file.', 'Could not format a.ts | It needs a program. Install it with: npm install -D prettier',
    'Could not format a.ts | prettier: wrong at (2:1)'
  ])
})

test('format on save: formats, then saves', async () => {
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, 'editor.formatOnSave': true } })
  const m = await model()
  program = async () => ({ text: 'a = 1\n' })
  expect(await saveDoc('a.ts')).toBe(true)
  expect([written, m.getValue(1)]).toEqual([['a = 1\n'], 'a = 1\n'])
  await model(':note/1')
  asked.length = 0
  await saveDoc(':note/1')
  expect(asked).toEqual([])
})

test('a formatter that fails does not stop the save, and a missing one is told once', async () => {
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, 'editor.formatOnSave': true } })
  await model()
  program = () => Promise.reject(new Error('prettier: wrong at (2:1)'))
  expect(await saveDoc('a.ts')).toBe(true)
  expect([written, toasts]).toEqual([['a  = 1\nb = 2\n'], ['Could not format a.ts | prettier: wrong at (2:1)']])
  program = async () => ({ missing: 'pip install ruff' })
  await saveDoc('a.ts')
  await saveDoc('a.ts')
  expect([written.length, toasts.length]).toEqual([3, 2])
})

test('off, saving formats nothing', async () => {
  await model()
  await saveDoc('a.ts')
  expect(asked).toEqual([])
})

test('a formatter the repo chose is not replaced by the server', async () => {
  const m = await model()
  clients = [server([EDIT])]
  program = async () => ({ missing: 'npm install -D prettier' })
  await expect(formatDoc('a.ts')).rejects.toThrow('Install it with: npm install -D prettier')
  expect(m.getValue(1)).toBe('a  = 1\nb = 2\n')
})
