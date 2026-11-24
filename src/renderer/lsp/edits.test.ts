// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('../monaco/setup', async () => {
  const monaco = await import('monaco-editor/editor/editor.api')
  return { monaco, setupMonaco: async () => monaco }
})
const toasts: string[] = []
vi.mock('zjkm-ui/toaster', () => ({ toast: (t: string) => void toasts.push(t) }))
vi.mock('./manager', () => ({ toWorkspacePath: (uri: string) => (uri.startsWith('file:///E:/r/') ? uri.slice(13) : null) }))
const { monaco } = await import('../monaco/setup')
const { applyEdits, applyWorkspaceEdit, versionsNow } = await import('./edits')
const { getModel, openDocs, release } = await import('../editor/models')

const edit = (line: number, from: number, to: number, newText: string, endLine = line) => ({
  range: { start: { line, character: from }, end: { line: endLine, character: to } }, newText
})

test('edits are applied together, whatever their order', () => {
  const text = 'one\ntwo\nthree'
  expect(applyEdits(text, [edit(0, 0, 3, 'ONE'), edit(2, 0, 5, 'THREE')])).toBe('ONE\ntwo\nTHREE')
  expect(applyEdits(text, [edit(2, 0, 5, 'THREE'), edit(0, 0, 3, 'ONE')])).toBe('ONE\ntwo\nTHREE')
  expect(applyEdits(text, [edit(0, 0, 0, 'a'), edit(0, 0, 0, 'b'), edit(0, 0, 1, 'c')])).toBe('abcne\ntwo\nthree')
  expect(applyEdits(text, [edit(0, 3, 0, '', 1)])).toBe('onetwo\nthree')
  expect(applyEdits(text, [edit(2, 5, 5, '!\n')])).toBe('one\ntwo\nthree!\n')
  expect(applyEdits('😀x', [edit(0, 2, 3, 'y')])).toBe('😀y')
  expect(applyEdits('', [edit(0, 0, 0, 'a')])).toBe('a')
  // How servers say "to the end".
  expect(applyEdits('a\nb\n', [edit(0, 0, 0, 'x', 2)])).toBe('x')
  expect(applyEdits('a', [edit(0, 0, 0, 'x', 1)])).toBe('x')
  expect(applyEdits('one\ntwo', [edit(0, 0, 9, 'a')])).toBe('a\ntwo')
})

test.each([
  [[edit(0, 0, 3, 'a'), edit(0, 2, 3, 'b')], 'overlap'], [[edit(5, 0, 0, 'a')], 'outside'],
  [[edit(0, 3, 1, 'a')], 'outside'], [[edit(-1, 0, 0, 'a')], 'outside'], [[edit(0, NaN, 0, 'a')], 'outside']
])('%j is refused', (edits, why) => {
  expect(() => applyEdits('one\ntwo', edits)).toThrow(why)
})

let disk: Record<string, { text: string; stamp: string }>
const written: string[] = []
beforeEach(() => {
  toasts.length = written.length = 0
  openDocs().forEach((d) => release(d.doc))
  disk = { 'a.ts': { text: 'one\n', stamp: '1' }, 'b.ts': { text: 'two\n', stamp: '1' }, 'c.ts': { text: 'three\n', stamp: '1' } }
  window.meicode = {
    fs: {
      read: async (p: string) => (disk[p] ? { kind: 'text', eol: '\r\n', bom: true, ...disk[p] } : Promise.reject(new Error('ENOENT'))),
      write: async (p: string, text: string, eol: string, bom: boolean, stamp: string) => {
        if (disk[p]!.stamp !== stamp) return { conflict: true }
        written.push(`${p} ${JSON.stringify(text + eol)} ${bom}`)
        disk[p] = { text, stamp: '2' }
        return { stamp: '2' }
      }
    }
  } as never
})
const u = (p: string) => `file:///E:/r/${p}`
const open = async (p: string) => (await getModel(p)) as import('monaco-editor').editor.ITextModel

test('open files change unsaved and can be undone, closed ones are written', async () => {
  const a = await open('a.ts')
  const ok = await applyWorkspaceEdit({
    documentChanges: [
      { textDocument: { uri: u('a.ts'), version: a.getVersionId() }, edits: [edit(0, 0, 3, 'ONE'), edit(0, 0, 0, '//')] },
      { textDocument: { uri: u('b.ts'), version: null }, edits: [edit(0, 0, 3, 'TWO')] }
    ],
    changes: { [u('c.ts')]: [edit(0, 0, 0, 'x')] }
  }, versionsNow())
  expect(ok).toBe(true)
  expect(a.getValue(1)).toBe('//ONE\n')
  expect(written).toEqual(['b.ts "TWO\\n\\r\\n" true', 'c.ts "xthree\\n\\r\\n" true'])
  expect(toasts).toEqual(['Changed 3 files. 2 that were not open are saved.'])
  ;(a as unknown as { undo(): void }).undo()
  expect(a.getValue(1)).toBe('one\n')
})

test('one open file needs no words', async () => {
  const a = await open('a.ts')
  expect(await applyWorkspaceEdit({ changes: { [u('a.ts')]: [edit(0, 0, 3, 'x')] } }, versionsNow())).toBe(true)
  expect([a.getValue(1), toasts]).toEqual(['x\n', []])
})

test('nothing changes after more typing', async () => {
  const a = await open('a.ts')
  const versions = versionsNow()
  a.pushEditOperations([], [{ range: new monaco.Range(1, 1, 1, 1), text: 'typed ' }], () => null)
  expect(await applyWorkspaceEdit({ changes: { [u('b.ts')]: [edit(0, 0, 3, 'x')], [u('a.ts')]: [edit(0, 0, 3, 'x')] } }, versions)).toBe(false)
  expect(await applyWorkspaceEdit({ documentChanges: [{ textDocument: { uri: u('a.ts'), version: a.getVersionId() - 1 }, edits: [edit(0, 0, 3, 'x')] }] }, versionsNow())).toBe(false)
  expect([a.getValue(1), written]).toEqual(['typed one\n', []])
  expect(toasts).toEqual(['The file changed meanwhile. Try again.', 'The file changed meanwhile. Try again.'])
})

test('a wrong edit changes nothing anywhere', async () => {
  const a = await open('a.ts')
  expect(await applyWorkspaceEdit({ changes: { [u('a.ts')]: [edit(0, 0, 3, 'x')], [u('b.ts')]: [edit(9, 0, 0, 'x')] } }, versionsNow())).toBe(false)
  expect([a.getValue(1), written, toasts]).toEqual(['one\n', [], ['The change could not be made. An edit is outside the text.']])
})

test('a closed file that changed on disk stops it, by name', async () => {
  const read = window.meicode.fs.read
  window.meicode.fs.read = (async (p: string) => {
    const content = await read(p)
    if (p === 'c.ts') disk['c.ts'] = { text: 'mine\n', stamp: '9' }
    return content
  }) as never
  expect(await applyWorkspaceEdit({ changes: { [u('b.ts')]: [edit(0, 0, 3, 'x')], [u('c.ts')]: [edit(0, 0, 3, 'x')] } }, new Map())).toBe(false)
  expect(disk['c.ts']!.text).toBe('mine\n')
  expect(toasts).toEqual(['c.ts changed meanwhile. The change was stopped there.'])
})

test.each([
  [{ documentChanges: [{ kind: 'create', uri: u('n.ts') }] }, 'It would create, rename or delete files.'],
  [{ changes: { 'file:///E:/elsewhere/x.ts': [edit(0, 0, 0, 'x')] } }, 'It would change files outside the opened folder.'],
  [{ changes: { [u('no.ts')]: [edit(0, 0, 0, 'x')] } }, 'ENOENT']
])('%j is refused', async (e, why) => {
  expect(await applyWorkspaceEdit(e as never, new Map())).toBe(false)
  expect(toasts).toEqual([`The change could not be made. ${why}`])
  expect(written).toEqual([])
})

test('nothing to change is fine', async () => {
  expect(await applyWorkspaceEdit({}, new Map())).toBe(true)
  expect(toasts).toEqual([])
})

test('a closed file is not changed at places that do not fit it', async () => {
  // Past the end of the line: the server knows another text.
  expect(await applyWorkspaceEdit({ changes: { [u('b.ts')]: [edit(0, 2, 9, 'x')] } }, versionsNow())).toBe(false)
  expect(toasts).toEqual(['The change could not be made. An edit is outside the text.'])
  // What would be renamed is not there.
  toasts.length = 0
  disk['b.ts'] = { text: '// new line\nuse(foo)\n', stamp: '1' }
  disk['c.ts'] = { text: 'foo("a", { foo })\n', stamp: '1' }
  const stale = { changes: { [u('c.ts')]: [edit(0, 0, 3, 'bar')], [u('b.ts')]: [edit(0, 4, 7, 'bar')] } }
  expect(await applyWorkspaceEdit(stale, versionsNow(), 'foo')).toBe(false)
  expect([written, toasts]).toEqual([[], ['b.ts is not what the language server knows. Try again, or restart the servers.']])
  const right = { changes: { [u('c.ts')]: [edit(0, 0, 3, 'bar'), edit(0, 11, 11, 'foo: '), edit(0, 11, 14, 'bar')], [u('b.ts')]: [edit(1, 4, 7, 'bar')] } }
  expect(await applyWorkspaceEdit(right, versionsNow(), 'foo')).toBe(true)
  expect([disk['b.ts'].text, disk['c.ts'].text]).toEqual(['// new line\nuse(bar)\n', 'bar("a", { foo: bar })\n'])
})

test('typing while closed files are written does not leave a change half done', async () => {
  const a = await open('a.ts')
  const write = window.meicode.fs.write
  window.meicode.fs.write = (async (...args: Parameters<typeof write>) => {
    a.pushEditOperations([], [{ range: new monaco.Range(2, 1, 2, 1), text: 'typed' }], () => null)
    return write(...args)
  }) as never
  expect(await applyWorkspaceEdit({ changes: { [u('a.ts')]: [edit(0, 0, 3, 'x')], [u('b.ts')]: [edit(0, 0, 3, 'x')] } }, versionsNow())).toBe(true)
  expect([a.getValue(1), disk['b.ts']!.text]).toEqual(['x\ntyped', 'x\n'])
})

test('a file opened since is left alone', async () => {
  const versions = versionsNow()
  const b = await open('b.ts')
  b.pushEditOperations([], [{ range: new monaco.Range(1, 1, 1, 1), text: 'mine ' }], () => null)
  expect(await applyWorkspaceEdit({ changes: { [u('b.ts')]: [edit(0, 0, 3, 'x')] } }, versions)).toBe(false)
  expect([b.getValue(1), toasts]).toEqual(['mine two\n', ['The file changed meanwhile. Try again.']])
})
