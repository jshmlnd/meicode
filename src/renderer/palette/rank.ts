import { defaultFilter } from 'cmdk'

export interface Pick {
  label: string
  detail?: string
  run: () => void
}

const MAX = 100

/** Filters here, not in cmdk, so a repo with 50,000 files renders only the best 100 rows. */
/** Scoring is slow, so on big lists only the likeliest rows are scored. */
const MAX_SCORED = 400

export function rank(items: Pick[], query: string): Pick[] {
  if (!query) return items.slice(0, MAX)
  const wanted = query.toLowerCase().replaceAll(' ', '')
  // 0: in the file name, 1: anywhere in the path, 2: letters in order.
  const tiers: Pick[][] = [[], [], []]
  for (const item of items) {
    const label = item.label.toLowerCase()
    const at = label.lastIndexOf(wanted)
    if (at >= 0) tiers[at > label.lastIndexOf('/') ? 0 : 1]!.push(item)
    else if (hasInOrder(label, wanted)) tiers[2]!.push(item)
  }
  const likely = tiers.flatMap((tier) => tier.sort((a, b) => a.label.length - b.label.length))
  return likely
    .slice(0, MAX_SCORED)
    .map((item) => ({ item, score: defaultFilter(item.label, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX)
    .map((x) => x.item)
}

function hasInOrder(text: string, letters: string): boolean {
  let at = -1
  for (const letter of letters) {
    at = text.indexOf(letter, at + 1)
    if (at < 0) return false
  }
  return true
}
