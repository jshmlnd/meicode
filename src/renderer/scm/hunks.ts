import { diffArrays } from 'diff'

/** One changed region, as 0-based line ranges. Text is compared with \n line endings. */
export interface Hunk {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
}

// Splitting 'a\n' gives ['a', ''], so a missing final newline shows up as an ordinary line difference.
const linesOf = (text: string) => text.split('\n')

export function hunksBetween(base: string, current: string): Hunk[] {
  if (base === current) return []
  const a = linesOf(base)
  const b = linesOf(current)
  const parts = diffArrays(a, b, { timeout: 1000 })
  // Too different to line up in time: treat everything as one change.
  if (!parts) return [{ oldStart: 0, oldCount: a.length, newStart: 0, newCount: b.length }]
  const hunks: Hunk[] = []
  let oldAt = 0
  let newAt = 0
  let open: Hunk | undefined
  for (const part of parts) {
    const count = part.value.length
    if (!part.added && !part.removed) {
      oldAt += count
      newAt += count
      open = undefined
      continue
    }
    if (!open) hunks.push((open = { oldStart: oldAt, oldCount: 0, newStart: newAt, newCount: 0 }))
    if (part.removed) {
      open.oldCount += count
      oldAt += count
    } else {
      open.newCount += count
      newAt += count
    }
  }
  return hunks
}

const replaceLines = (lines: string[], at: number, count: number, by: string[]) =>
  lines.slice(0, at).concat(by, lines.slice(at + count)).join('\n')

/** `base` with only this hunk's change applied. */
export function stageHunk(base: string, current: string, h: Hunk): string {
  const added = linesOf(current).slice(h.newStart, h.newStart + h.newCount)
  return replaceLines(linesOf(base), h.oldStart, h.oldCount, added)
}

/** `current` with only this hunk's change undone. */
export function revertHunk(base: string, current: string, h: Hunk): string {
  const removed = linesOf(base).slice(h.oldStart, h.oldStart + h.oldCount)
  return replaceLines(linesOf(current), h.newStart, h.newCount, removed)
}

/** The hunk at a 1-based line of the current text. A deletion belongs to the lines on both sides of it. */
export function hunkAtLine(hunks: Hunk[], line: number): Hunk | undefined {
  return hunks.find((h) =>
    h.newCount > 0
      ? line > h.newStart && line <= h.newStart + h.newCount
      : line === h.newStart || line === h.newStart + 1
  )
}
