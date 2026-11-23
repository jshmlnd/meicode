import { hunksBetween } from './hunks'

/** 1-based lines of the current text. `deletedAfter` 0 means deleted at the very top. */
export function lineChanges(base: string, current: string) {
  const added: number[] = []
  const modified: number[] = []
  const deletedAfter: number[] = []
  for (const h of hunksBetween(base, current)) {
    if (h.newCount === 0) deletedAfter.push(h.newStart)
    const into = h.oldCount === 0 ? added : modified
    for (let i = 1; i <= h.newCount; i++) into.push(h.newStart + i)
  }
  return { added, modified, deletedAfter }
}
