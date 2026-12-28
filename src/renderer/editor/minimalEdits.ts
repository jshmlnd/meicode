import type { editor } from 'monaco-editor/editor/editor.api'
import { hunksBetween } from '../scm/hunks'

const ALL = { startLineNumber: 1, startColumn: 1, endLineNumber: Number.MAX_SAFE_INTEGER, endColumn: 1 }

/** Touches only the lines that differ, so cursors stay where they are. */
export function minimalEdits(before: string, after: string): editor.IIdentifiedSingleEditOperation[] {
  const hunks = hunksBetween(before, after)
  if (!hunks) return [{ range: ALL, text: after }]
  const [old, now] = [before.split('\n'), after.split('\n')]
  const endOf = (line: number) => ({ line: line + 1, column: old[line]!.length + 1 })
  return hunks.map(({ oldStart, oldCount, newStart, newCount }) => {
    const lines = now.slice(newStart, newStart + newCount)
    const oldEnd = oldStart + oldCount
    const between = (a: { line: number; column: number }, b: { line: number; column: number }) => ({
      startLineNumber: a.line, startColumn: a.column, endLineNumber: b.line, endColumn: b.column
    })
    const start = { line: oldStart + 1, column: 1 }
    if (oldEnd < old.length) return { range: between(start, { line: oldEnd + 1, column: 1 }), text: lines.map((l) => l + '\n').join('') }
    // The last line has no line break after it, so the one before it goes or comes.
    const end = endOf(old.length - 1)
    if (oldStart === 0) return { range: between(start, end), text: lines.join('\n') }
    return { range: between(endOf(oldStart - 1), end), text: lines.map((l) => '\n' + l).join('') }
  })
}
