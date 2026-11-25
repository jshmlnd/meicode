// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest'
import type { FileContent } from '../../shared/api'
import * as m from './models'

vi.mock('../monaco/setup', async () => {
  const monaco = await import('monaco-editor/editor/editor.api')
  return { monaco, setupMonaco: async () => monaco }
})

type TextFile = Extract<FileContent, { kind: 'text' }>
let disk: Record<string, FileContent>
let clock: number
const write = vi.fn()
const noteWrite = vi.fn()

beforeEach(() => {
  ;['a.txt', 'b.ts', 'later.txt', ':note/3'].forEach(m.release)
  clock = 100
  disk = { 'a.txt': { kind: 'text', text: 'one\ntwo\n', eol: '\r\n', bom: true, stamp: '1' } }
  write.mockReset()
  write.mockImplementation(async (path: string, text: string, eol: '\n', bom: boolean) => {
    disk[path] = { kind: 'text', text, eol, bom, stamp: String(++clock) }
    return { stamp: String(clock) }
  })
  noteWrite.mockReset()
  noteWrite.mockImplementation(async (id: number, text: string) => {
    disk[`:note/${id}`] = { kind: 'text', text, eol: '\n', bom: false, stamp: String(++clock) }
    return { stamp: String(clock) }
  })
  window.meicode = {
    fs: { read: async (p: string) => disk[p] ?? Promise.reject(new Error('ENOENT')), write },
    notes: { read: async (id: number) => disk[`:note/${id}`] ?? Promise.reject(new Error('deleted')), write: noteWrite },
    settings: { readRaw: async () => '{}', writeRaw: vi.fn(async () => {}) }
  } as never
})

async function openText(path = 'a.txt') {
  const model = await m.getModel(path)
  if (typeof model === 'string') throw new Error(model)
  return model
}
const type = (model: { pushEditOperations: Function }, text: string) =>
  model.pushEditOperations([], [{ range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text }], () => null)

test('reconcileDiskChange', () => {
  expect(m.reconcileDiskChange(false)).toBe('reload')
  expect(m.reconcileDiskChange(true)).toBe('keep-and-warn')
})

test('one shared model per path, even when opened twice at once', async () => {
  const [a, b] = await Promise.all([m.getModel('a.txt'), m.getModel('a.txt')])
  expect(a).toBe(b)
})

test('editing makes it dirty, saving keeps line endings and BOM and makes it clean', async () => {
  const model = await openText()
  expect(m.isDirty('a.txt')).toBe(false)
  type(model, 'X')
  expect([m.isDirty('a.txt'), m.hasDirty()]).toEqual([true, true])
  await m.save('a.txt')
  expect(write).toHaveBeenCalledExactlyOnceWith('a.txt', 'Xone\ntwo\n', '\r\n', true, '1')
  expect([m.isDirty('a.txt'), m.hasDirty()]).toEqual([false, false])
})

test('undoing back to the saved text is clean again', async () => {
  const model = await openText()
  type(model, 'X')
  await (model as unknown as { undo(): void | Promise<void> }).undo()
  expect(m.isDirty('a.txt')).toBe(false)
})

test('typing while a save is in flight stays dirty', async () => {
  const model = await openText()
  type(model, 'X')
  let finishWrite = () => {}
  const started = new Promise<void>((writeStarted) =>
    write.mockImplementationOnce(() => {
      writeStarted()
      return new Promise((r) => (finishWrite = () => r({ stamp: '2' })))
    })
  )
  const saving = m.save('a.txt')
  await started
  type(model, 'Y')
  finishWrite()
  await saving
  expect(m.isDirty('a.txt')).toBe(true)
})

test('a failed save rejects and stays dirty, and the next save works', async () => {
  type(await openText(), 'X')
  write.mockRejectedValueOnce(new Error('EACCES'))
  await expect(m.save('a.txt')).rejects.toThrow('EACCES')
  expect(m.isDirty('a.txt')).toBe(true)
  await m.save('a.txt')
  expect(m.isDirty('a.txt')).toBe(false)
})

test('a clean document reloads when the file changes on disk', async () => {
  const model = await openText()
  disk['a.txt'] = { ...(disk['a.txt'] as TextFile), text: 'new\n', eol: '\n', bom: false, stamp: '50' }
  expect(await m.diskChanged('a.txt')).toBe('reload')
  expect(model.getValue(1)).toBe('new\n')
  expect(m.isDirty('a.txt')).toBe(false)
  type(model, 'X')
  await m.save('a.txt')
  expect(write).toHaveBeenLastCalledWith('a.txt', 'Xnew\n', '\n', false, '50')
})

test('a dirty document keeps its edits and is marked as conflicting until saved', async () => {
  const model = await openText()
  type(model, 'X')
  disk['a.txt'] = { ...(disk['a.txt'] as TextFile), text: 'theirs\n', stamp: '50' }
  expect(await m.diskChanged('a.txt')).toBe('keep-and-warn')
  expect(model.getValue(1)).toBe('Xone\ntwo\n')
  expect(m.isConflicted('a.txt')).toBe(true)
  expect(await m.save('a.txt')).toBe('conflict')
  expect(write).not.toHaveBeenCalled()
  expect(await m.save('a.txt', true)).toBe('saved')
  expect(m.isConflicted('a.txt')).toBe(false)
})

test('our own save is not mistaken for an outside change, even when typing goes on', async () => {
  const model = await openText()
  type(model, 'X')
  await m.save('a.txt')
  type(model, 'Y')
  expect(await m.diskChanged('a.txt')).toBe(null)
  expect(m.isConflicted('a.txt')).toBe(false)
})

test('a deleted file keeps its text open', async () => {
  const model = await openText()
  delete disk['a.txt']
  expect(await m.diskChanged('a.txt')).toBe(null)
  expect(model.getValue(1)).toBe('one\ntwo\n')
})

test('releasing drops the edits; reopening reads the disk again', async () => {
  type(await openText(), 'X')
  m.release('a.txt')
  expect(m.hasDirty()).toBe(false)
  expect((await openText()).getValue(1)).toBe('one\ntwo\n')
})

test('a renamed document keeps its edits under the new path', async () => {
  type(await openText(), 'X')
  m.renameDocs('a.txt', 'b.ts')
  expect([m.isDirty('a.txt'), m.isDirty('b.ts')]).toEqual([false, true])
  await m.save('b.ts')
  expect(write).toHaveBeenCalledExactlyOnceWith('b.ts', 'Xone\ntwo\n', '\r\n', true, '1')
})

test('binary and oversized files have no model', async () => {
  disk['b'] = { kind: 'binary' }
  disk['t'] = { kind: 'tooLarge', size: 9 }
  expect(await m.getModel('b')).toBe('binary')
  expect(await m.getModel('t')).toBe('tooLarge')
})

test('a file that fails to open can be retried', async () => {
  await expect(m.getModel('later.txt')).rejects.toThrow('ENOENT')
  disk['later.txt'] = { kind: 'text', text: 'ok', eol: '\n', bom: false, stamp: '1' }
  expect((await openText('later.txt')).getValue(1)).toBe('ok')
})

test('a disk change nobody reported still stops the save', async () => {
  const model = await openText()
  type(model, 'X')
  write.mockResolvedValueOnce({ conflict: true })
  expect(await m.save('a.txt')).toBe('conflict')
  expect([m.isDirty('a.txt'), m.isConflicted('a.txt')]).toEqual([true, true])
  expect(await m.save('a.txt', true)).toBe('saved')
  expect(write.mock.lastCall![4]).toBeUndefined()
})

test('which open documents an event can concern', async () => {
  disk['src/a.ts'] = { kind: 'text', text: '', eol: '\n', bom: false, stamp: '1' }
  await openText()
  await openText('src/a.ts')
  expect(m.affectedBy({ type: 'change', path: 'a.txt' })).toEqual(['a.txt'])
  expect(m.affectedBy({ type: 'add', path: 'src' })).toEqual(['src/a.ts'])
  expect(m.affectedBy({ type: 'change', path: 'src' })).toEqual([])
  expect(m.affectedBy({ type: 'change', path: '' }).sort()).toEqual(['a.txt', 'src/a.ts'])
  m.release('src/a.ts')
})

test('a note loads as Markdown, saves with its stamp, and keeps unsaved edits when another window saves it', async () => {
  // Monaco gives a model of an unknown language as plain text.
  ;(await import('monaco-editor/editor/editor.api')).languages.register({ id: 'markdown' })
  disk[':note/3'] = { kind: 'text', text: '# hi\n', eol: '\n', bom: false, stamp: '0' }
  const model = await openText(':note/3')
  expect(model.getLanguageId()).toBe('markdown')
  type(model, 'x')
  expect(await m.save(':note/3')).toBe('saved')
  expect(noteWrite).toHaveBeenLastCalledWith(3, 'x# hi\n', '0')
  expect(m.isDirty(':note/3')).toBe(false)

  disk[':note/3'] = { kind: 'text', text: 'theirs\n', eol: '\n', bom: false, stamp: '8' }
  expect(await m.diskChanged(':note/3')).toBe('reload')
  expect(model.getValue()).toBe('theirs\n')

  type(model, 'mine ')
  disk[':note/3'] = { kind: 'text', text: 'theirs again\n', eol: '\n', bom: false, stamp: '9' }
  expect(await m.diskChanged(':note/3')).toBe('keep-and-warn')
  expect(await m.save(':note/3')).toBe('conflict')
  expect(await m.save(':note/3', true)).toBe('saved')
  expect(noteWrite).toHaveBeenLastCalledWith(3, 'mine theirs\n', undefined)
})

test('tells what happens to documents', async () => {
  const seen: string[] = []
  const stop = m.onDocEvent((e) => seen.push(`${e.type} ${e.doc}${e.changes ? ` ${e.changes.length}` : ''}`))
  const model = await openText()
  type(model, 'x')
  await m.save('a.txt')
  m.renameDocs('a.txt', 'b.ts')
  type(model, 'y')
  disk['b.ts'] = { kind: 'text', text: 'other\n', eol: '\n', bom: false, stamp: 'z' }
  await m.diskChanged('b.ts')
  expect(m.openDocs().map((d) => d.doc)).toEqual(['b.ts'])
  m.release('b.ts')
  expect(seen).toEqual([
    'open a.txt', 'change a.txt 1', 'save a.txt', 'close a.txt', 'open b.ts', 'change b.ts 1', 'close b.ts'
  ])
  stop()
  await openText()
  expect(seen.length).toBe(7)
  m.release('a.txt')
})

test('a file changed outside counts as saved', async () => {
  await openText()
  const seen: string[] = []
  const stop = m.onDocEvent((e) => seen.push(e.type))
  disk['a.txt'] = { kind: 'text', text: 'other\n', eol: '\n', bom: false, stamp: 'z' }
  await m.diskChanged('a.txt')
  stop()
  expect(seen).toEqual(['change', 'save'])
})

test('a language from an extension reaches open documents, and leaves the others alone', async () => {
  const { monaco } = await import('../monaco/setup')
  const { setExtraLanguages } = await import('../../shared/languages')
  disk['b.ts'] = { kind: 'text', text: 'x', eol: '\n', bom: false, stamp: '1' }
  disk['later.txt'] = { kind: 'text', text: 'x', eol: '\n', bom: false, stamp: '1' }
  monaco.languages.register({ id: 'typescript' })
  const [a] = [await openText('later.txt'), await openText('b.ts')]
  const told: string[] = []
  const stop = m.onDocEvent((e) => void told.push(`${e.type} ${e.doc} ${e.model.getLanguageId()}`))
  setExtraLanguages([{ id: 'notes', extensions: ['txt'], filenames: [] }])
  m.refreshLanguages()
  expect([a.getLanguageId(), told]).toEqual(['plaintext', []])
  monaco.languages.register({ id: 'notes' })
  m.refreshLanguages()
  m.refreshLanguages()
  expect(a.getLanguageId()).toBe('notes')
  expect(told).toEqual(['close later.txt plaintext', 'open later.txt notes'])
  setExtraLanguages([])
  m.refreshLanguages()
  expect(a.getLanguageId()).toBe('plaintext')
  stop()
})
