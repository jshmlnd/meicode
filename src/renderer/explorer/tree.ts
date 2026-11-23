import type { DirEntry, FsEvent } from '../../shared/api'

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export const sortEntries = (entries: DirEntry[]): DirEntry[] =>
  entries
    .filter((e) => e.name !== '.git')
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || collator.compare(a.name, b.name))

export const parentDir = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))

export function dirsToRefresh(events: FsEvent[], loaded: ReadonlySet<string>): string[] {
  // Lost events: every loaded folder may be out of date.
  if (events.some((e) => e.path === '')) return [...loaded]
  const parents = events.filter((e) => e.type !== 'change').map((e) => parentDir(e.path))
  return [...new Set(parents)].filter((dir) => loaded.has(dir))
}
