import type { BlameLine } from '../../shared/api'
import type { Hunk } from './hunks'

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86400],
  ['month', 30 * 86400],
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60]
]
const relative = new Intl.RelativeTimeFormat('en')

function ago(seconds: number): string {
  const unit = UNITS.find(([, size]) => seconds >= size)
  return unit ? relative.format(-Math.floor(seconds / unit[1]), unit[0]) : 'just now'
}

export function blameText(b: BlameLine | undefined, now: number): string {
  if (!b) return ''
  if (/^0+$/.test(b.sha)) return 'You, Uncommitted changes'
  return `${b.author}, ${ago(now / 1000 - b.authorTime)} • ${b.summary}`
}

/** Where a 1-based buffer line is in the saved file, or undefined if it was edited since. */
export function savedLine(sinceSave: Hunk[], line: number): number | undefined {
  let shift = 0
  for (const h of sinceSave) {
    if (line <= h.newStart) break
    if (line <= h.newStart + h.newCount) return undefined
    shift += h.oldCount - h.newCount
  }
  return line + shift
}
