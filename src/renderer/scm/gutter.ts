import { hunksBetween } from './hunks'

/** Runs while typing, so it must give up long before anyone notices. */
const BUDGET_MS = 50

/** 1-based lines of the current text. `deletedAfter` 0 means deleted at the very top. Null when too different. */
export function lineChanges(base: string, current: string) {
  const hunks = hunksBetween(base, current, BUDGET_MS)
  if (!hunks) return null
  const added: number[] = []
  const modified: number[] = []
  const deletedAfter: number[] = []
  for (const h of hunks) {
    if (h.newCount === 0) deletedAfter.push(h.newStart)
    const into = h.oldCount === 0 ? added : modified
    for (let i = 1; i <= h.newCount; i++) into.push(h.newStart + i)
  }
  return { added, modified, deletedAfter }
}
