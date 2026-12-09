import { expect, test } from 'vitest'
import * as Y from 'yjs'
import { adoptText, bindText, cursorOf, rangeOf, type Pos, type Range, type TextModel } from './doc'

/** The part of a Monaco model that doc.ts uses, over a string (offsets are UTF-16, as in Monaco). */
class Fake implements TextModel {
  value: string
  edits: { range: Range; text: string }[][] = []
  private listeners = new Set<(e: { changes: { rangeOffset: number; rangeLength: number; text: string }[] }) => void>()
  constructor(value = '') {
    this.value = value
  }
  getValue = () => this.value
  getOffsetAt({ lineNumber, column }: Pos): number {
    const lines = this.value.split('\n')
    return lines.slice(0, lineNumber - 1).reduce((n, l) => n + l.length + 1, 0) + column - 1
  }
  getPositionAt(offset: number): Pos {
    const before = this.value.slice(0, offset).split('\n')
    return { lineNumber: before.length, column: before[before.length - 1]!.length + 1 }
  }
  applyEdits(edits: { range: Range; text: string }[]): void {
    this.edits.push(edits)
    const list = edits
      .map((e) => ({ from: this.getOffsetAt({ lineNumber: e.range.startLineNumber, column: e.range.startColumn }), to: this.getOffsetAt({ lineNumber: e.range.endLineNumber, column: e.range.endColumn }), text: e.text }))
      .sort((a, b) => b.from - a.from)
    const changes = list.map((c) => ({ rangeOffset: c.from, rangeLength: c.to - c.from, text: c.text }))
    for (const c of list) this.value = this.value.slice(0, c.from) + c.text + this.value.slice(c.to)
    this.listeners.forEach((l) => l({ changes }))
  }
  onDidChangeContent(cb: (e: { changes: { rangeOffset: number; rangeLength: number; text: string }[] }) => void) {
    this.listeners.add(cb)
    return { dispose: () => void this.listeners.delete(cb) }
  }
  /** The user types: replaces [from, to). */
  type(from: number, to: number, text: string) {
    this.applyEdits([{ range: rangeAt(this, from, to), text }])
  }
}
const rangeAt = (m: Fake, from: number, to: number): Range => {
  const a = m.getPositionAt(from)
  const b = m.getPositionAt(to)
  return { startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column }
}

function peer(text = '') {
  const doc = new Y.Doc()
  const ytext = doc.getText('t')
  const model = new Fake()
  const origin = {}
  if (text) doc.transact(() => ytext.insert(0, text))
  adoptText(model, ytext)
  const unbind = bindText(ytext, model, origin)
  return { doc, ytext, model, unbind }
}
/** Wires two peers so updates travel (or not, until `flush`). */
function link(a: ReturnType<typeof peer>, b: ReturnType<typeof peer>) {
  const queue: [Y.Doc, Uint8Array][] = []
  a.doc.on('update', (u: Uint8Array, o: unknown) => o !== 'remote' && queue.push([b.doc, u]))
  b.doc.on('update', (u: Uint8Array, o: unknown) => o !== 'remote' && queue.push([a.doc, u]))
  return () => {
    for (const [doc, u] of queue.splice(0)) Y.applyUpdate(doc, u, 'remote')
  }
}

test('typing in the model reaches the text, and the text reaches the model', () => {
  const a = peer('hello')
  a.model.type(5, 5, ' world')
  expect(a.ytext.toString()).toBe('hello world')
  a.doc.transact(() => a.ytext.delete(0, 6), 'elsewhere')
  expect(a.model.getValue()).toBe('world')
})

test('adopting a text starts the model from it', () => {
  const a = peer('one\ntwo')
  expect(a.model.getValue()).toBe('one\ntwo')
})

test('both typing on the same line at once end with the same text', () => {
  const a = peer('const x = 1')
  const b = peer()
  Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote')
  const flush = link(a, b)
  a.model.type(0, 0, 'export ')
  b.model.type(11, 11, ';')
  b.model.type(6, 7, 'y')
  flush()
  expect(a.model.getValue()).toBe(b.model.getValue())
  expect(a.model.getValue()).toBe(a.ytext.toString())
  expect(a.model.getValue()).toBe('export const y = 1;')
})

test('a large paste, and text with emoji and lines, are kept exactly', () => {
  const a = peer('a😀b\nc')
  const b = peer()
  Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), 'remote')
  const flush = link(a, b)
  const big = 'line of text\n'.repeat(15_000)
  a.model.type(3, 3, big)
  b.model.type(1, 3, '🎉')
  flush()
  expect(a.model.getValue()).toBe(b.model.getValue())
  expect(b.model.getValue()).toBe('a🎉' + big + 'b\nc')
  expect(a.ytext.toString()).toBe(a.model.getValue())
})

test('a change applied from the text does not come back as an update', () => {
  const a = peer('abc')
  const updates: unknown[] = []
  a.doc.on('update', (_u: Uint8Array, o: unknown) => updates.push(o))
  a.doc.transact(() => a.ytext.insert(1, 'X'), 'remote')
  expect(a.model.getValue()).toBe('aXbc')
  expect(updates).toEqual(['remote'])
})

test('after unbinding nothing moves either way', () => {
  const a = peer('abc')
  a.unbind()
  a.model.type(0, 0, 'x')
  expect(a.ytext.toString()).toBe('abc')
  a.doc.transact(() => a.ytext.insert(0, 'y'))
  expect(a.model.getValue()).toBe('xabc')
})

test('adopting changes only the part that differs', () => {
  const doc = new Y.Doc()
  const ytext = doc.getText('t')
  ytext.insert(0, 'aaa XX zzz')
  const model = new Fake('aaa YYY zzz')
  adoptText(model, ytext)
  expect(model.value).toBe('aaa XX zzz')
  expect(model.edits).toHaveLength(1)
  expect(model.edits[0]).toEqual([{ range: { startLineNumber: 1, startColumn: 5, endLineNumber: 1, endColumn: 8 }, text: 'XX' }])
  adoptText(model, ytext)
  expect(model.edits).toHaveLength(1)
})

test('a cursor stays on its text when text is inserted before it', () => {
  const a = peer('hello world')
  const c = cursorOf(a.ytext, 6, 11)
  a.model.type(0, 0, 'oh, ')
  expect(rangeOf(a.ytext, c, a.doc)).toEqual({ anchor: 10, head: 15 })
})

test('a cursor in deleted text goes to where it was; one from another text is nothing', () => {
  const a = peer('hello world')
  const c = cursorOf(a.ytext, 6, 8)
  a.model.type(5, 11, '')
  expect(rangeOf(a.ytext, c, a.doc)).toEqual({ anchor: 5, head: 5 })
  const od = new Y.Doc()
  const other = od.getText('u')
  other.insert(0, 'zzz')
  expect(rangeOf(a.ytext, cursorOf(other, 1, 2), a.doc)).toBeNull()
})
