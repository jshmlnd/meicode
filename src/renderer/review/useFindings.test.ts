// @vitest-environment jsdom
import type { editor } from 'monaco-editor/editor/editor.api'
import { beforeEach, expect, test, vi } from 'vitest'
import type { FileContent } from '../../shared/api'
import { diskChanged, getModel, release } from '../editor/models'
import type { Finding } from './findings'
import { isHere } from './open'
import { isChanged, placeIn } from './useFindings'

vi.mock('../monaco/setup', async () => {
  const monaco = await import('monaco-editor/editor/editor.api')
  return { monaco, setupMonaco: async () => monaco }
})
vi.mock('../palette/Palette', () => ({ pick: () => {} }))

const LINES = Array.from({ length: 40 }, (_, i) => `line${i + 1}`)
let disk: FileContent
const put = (lines: string[], stamp: string) => (disk = { kind: 'text', text: lines.join('\n'), eol: '\n', bom: false, stamp })
beforeEach(() => {
  release('a.ts')
  put(LINES, '1')
  window.meicode = { fs: { read: async () => disk } } as never
})
const f = (line: number, id = 'x') => ({ id, path: 'a.ts', line, text: `line${line}` }) as Finding
const open = async () => (await getModel('a.ts')) as editor.ITextModel
const reload = async (lines: string[]) => {
  put(lines, String(Math.random()))
  expect(await diskChanged('a.ts')).toBe('reload')
}
const textAt = (model: editor.ITextModel, line: number | null) => line && model.getLineContent(line)

test('findings keep their lines when the file is read again', async () => {
  const model = await open()
  const all = [f(5, 'a'), f(20, 'b'), f(35, 'c')]
  expect(all.map((x) => placeIn(model, x))).toEqual([5, 20, 35])
  await reload(['new1', 'new2', 'new3', ...LINES])
  expect(all.map((x) => textAt(model, placeIn(model, x)))).toEqual(['line5', 'line20', 'line35'])
  await reload(LINES.filter((_, i) => i < 10 || i > 15))
  expect(all.map((x) => textAt(model, placeIn(model, x)))).toEqual(['line5', 'line20', 'line35'])
})

test('a line that the agent rewrote is marked, the others stay', async () => {
  const model = await open()
  const all = [f(5, 'a'), f(20, 'b')]
  all.forEach((x) => placeIn(model, x))
  await reload(LINES.flatMap((l) => (l === 'line5' ? ['fixed', 'and more'] : [l])))
  expect(all.map((x) => isChanged(model, x))).toEqual([true, false])
  expect(textAt(model, placeIn(model, all[1]!))).toBe('line20')
})

test('deleted and undone, and typed into', async () => {
  const model = await open()
  const one = f(20)
  placeIn(model, one)
  expect(isChanged(model, one)).toBe(false)
  model.pushEditOperations([], [{ range: { startLineNumber: 20, startColumn: 1, endLineNumber: 21, endColumn: 1 }, text: '' }], () => null)
  expect(placeIn(model, one)).toBeNull()
  expect(isChanged(model, one)).toBe(true)
  await model.undo()
  expect(placeIn(model, one)).toBe(20)
  model.pushEditOperations([], [{ range: { startLineNumber: 20, startColumn: 3, endLineNumber: 20, endColumn: 3 }, text: 'XX' }], () => null)
  expect(placeIn(model, one)).toBe(20)
  expect(isChanged(model, one)).toBe(true)
})

test('a review belongs to its branch', () => {
  expect(isHere({ head: null, branch: null }, 'main')).toBe(true)
  expect(isHere({ head: null, branch: 'feat' }, 'feat')).toBe(true)
  expect(isHere({ head: null, branch: 'feat' }, 'main')).toBe(false)
  expect(isHere({ head: 'abc', branch: 'feat' }, 'main')).toBe(false)
  expect(isHere({ head: 'abc', branch: 'feat' }, 'feat')).toBe(true)
})
