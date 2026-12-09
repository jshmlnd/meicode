import * as Y from 'yjs'

export interface Pos { lineNumber: number; column: number }
export interface Range { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
/** The part of a Monaco model that this file uses. */
export interface TextModel {
  getValue(): string
  getOffsetAt(p: Pos): number
  getPositionAt(o: number): Pos
  applyEdits(edits: { range: Range; text: string }[]): void
  onDidChangeContent(cb: (e: { changes: { rangeOffset: number; rangeLength: number; text: string }[] }) => void): { dispose(): void }
}

const rangeOf_ = (m: TextModel, from: number, to: number): Range => {
  const a = m.getPositionAt(from)
  const b = m.getPositionAt(to)
  return { startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column }
}

const undoers = new WeakMap<Y.Text, Y.UndoManager>()
/** Undo and redo for what this person typed in a bound text; Monaco's own stack knows nothing of other people's edits. */
export const undoOf = (ytext: Y.Text): Y.UndoManager | undefined => undoers.get(ytext)

/** Keeps the model and the text the same. Changes made here carry `origin`; returns the way to stop. */
export function bindText(ytext: Y.Text, model: TextModel, origin: object): () => void {
  let applying = false
  const typed = model.onDidChangeContent(({ changes }) => {
    if (applying) return
    // Highest offset first, so the others still point where they did.
    const list = [...changes].sort((a, b) => b.rangeOffset - a.rangeOffset)
    ytext.doc!.transact(() => {
      for (const c of list) {
        if (c.rangeLength) ytext.delete(c.rangeOffset, c.rangeLength)
        if (c.text) ytext.insert(c.rangeOffset, c.text)
      }
    }, origin)
  })
  const observer = (event: Y.YTextEvent) => {
    if (event.transaction.origin === origin) return
    applying = true
    try {
      let at = 0
      // Each step is in the coordinates the one before it left behind.
      for (const op of event.delta) {
        if (op.retain) at += op.retain
        else if (op.insert !== undefined) {
          const text = String(op.insert)
          model.applyEdits([{ range: rangeOf_(model, at, at), text }])
          at += text.length
        } else if (op.delete) model.applyEdits([{ range: rangeOf_(model, at, at + op.delete), text: '' }])
      }
    } finally {
      applying = false
    }
  }
  ytext.observe(observer)
  const undo = new Y.UndoManager(ytext, { trackedOrigins: new Set([origin]), captureTimeout: 500 })
  undoers.set(ytext, undo)
  return () => {
    typed.dispose()
    ytext.unobserve(observer)
    undo.destroy()
    undoers.delete(ytext)
  }
}

/** Makes the model say what the text says, by changing only the part that differs. */
export function adoptText(model: TextModel, ytext: Y.Text): void {
  const had = model.getValue()
  const want = ytext.toString()
  let start = 0
  while (start < had.length && start < want.length && had[start] === want[start]) start++
  let end = 0
  while (end < had.length - start && end < want.length - start && had[had.length - 1 - end] === want[want.length - 1 - end]) end++
  if (had.length === want.length && start === had.length) return
  model.applyEdits([{ range: rangeOf_(model, start, had.length - end), text: want.slice(start, want.length - end) }])
}

/** A selection that survives other people's edits, in a form that goes over the wire. */
export interface Cursor { anchor: unknown; head: unknown }
const relative = (ytext: Y.Text, index: number) => Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(ytext, index))
export const cursorOf = (ytext: Y.Text, anchor: number, head: number): Cursor => ({ anchor: relative(ytext, anchor), head: relative(ytext, head) })

/** Where the cursor is now, or null when it does not belong to this text. */
export function rangeOf(ytext: Y.Text, c: Cursor, doc: Y.Doc): { anchor: number; head: number } | null {
  try {
    const at = (p: unknown) => {
      const abs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(p), doc)
      return abs && abs.type === ytext ? abs.index : null
    }
    const anchor = at(c.anchor)
    const head = at(c.head)
    return anchor === null || head === null ? null : { anchor, head }
  } catch {
    return null
  }
}
