import { defaultFilter } from 'cmdk'

export interface Pick {
  label: string
  detail?: string
  run: () => void
}

const MAX = 100

/** Filters here, not in cmdk, so a repo with 50,000 files renders only the best 100 rows. */
export function rank(items: Pick[], query: string): Pick[] {
  if (!query) return items.slice(0, MAX)
  return items
    .map((item) => ({ item, score: defaultFilter(item.label, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX)
    .map((x) => x.item)
}
