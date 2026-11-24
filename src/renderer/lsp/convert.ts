import type { editor, IRange } from 'monaco-editor/editor/editor.api'
import type { Diagnostic, Range } from 'vscode-languageserver-protocol'

export const toRange = ({ start, end }: Range): IRange => ({
  startLineNumber: start.line + 1, startColumn: start.character + 1, endLineNumber: end.line + 1, endColumn: end.character + 1
})

export const fromRange = (r: IRange): Range => ({
  start: { line: r.startLineNumber - 1, character: r.startColumn - 1 }, end: { line: r.endLineNumber - 1, character: r.endColumn - 1 }
})

/** From LSP's error, warning, information, hint. */
const SEVERITY = [8, 8, 4, 2, 1]

export const toMarker = (d: Diagnostic): editor.IMarkerData => ({
  ...toRange(d.range),
  message: typeof d.message === 'string' ? d.message : d.message.value,
  severity: SEVERITY[d.severity ?? 1] ?? 8,
  source: d.source,
  code: d.code === undefined ? undefined : String(d.code),
  // Unnecessary and deprecated have the same numbers.
  tags: d.tags
})
