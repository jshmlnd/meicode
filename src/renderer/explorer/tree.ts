import type { DirEntry, FsEvent } from '../../shared/api'

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export const sortEntries = (entries: DirEntry[]): DirEntry[] =>
  entries
    .filter((e) => e.name !== '.git')
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || collator.compare(a.name, b.name))

export const parentDir = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))

export const dirsToRefresh = (events: FsEvent[], loaded: ReadonlySet<string>): string[] => [
  ...new Set(
    events
      .filter((e) => e.type !== 'change')
      .map((e) => parentDir(e.path))
      .filter((dir) => loaded.has(dir))
  )
]
