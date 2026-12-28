import { useEffect, useState } from 'react'
import { Breadcrumbs } from '@/components/breadcrumbs'
import type { DirEntry } from '../../shared/api'
import { revealFolder } from '../explorer/Explorer'
import { fileIcon, folderIcon, iconUrl } from '../explorer/icons'
import { parentDir, sortEntries } from '../explorer/tree'
import { workspaceFs } from '../workspaceFs'
import { open } from './actions'

// shortcut: a folder with more entries shows only these, add a filter to the menu if that gets in the way
const MAX = 200
const icon = (name: string) => <img src={iconUrl(name)} alt="" draggable={false} className="size-4" />
const iconOf = ({ name, isDir }: Pick<DirEntry, 'name' | 'isDir'>) => icon(isDir ? folderIcon(name, false) : fileIcon(name))

/** The path of a file. Every step opens what is next to it. */
export function Crumbs({ path }: { path: string }) {
  const [near, setNear] = useState<Record<string, DirEntry[]>>({})
  useEffect(() => {
    let gone = false
    const dirs = ['']
    for (let dir = parentDir(path); dir; dir = parentDir(dir)) dirs.push(dir)
    // A folder that cannot be read, such as one of a deleted file, has no menu.
    void Promise.all(dirs.map(async (dir) => [dir, sortEntries(await workspaceFs.readDir(dir).catch(() => []))] as const)).then(
      (read) => !gone && setNear(Object.fromEntries(read))
    )
    return () => void (gone = true)
  }, [path])

  const parts = path.split('/')
  return (
    <Breadcrumbs
      label="File path"
      size="sm"
      className="shrink-0 px-3 py-1"
      items={parts.map((name, i) => {
        const entries = near[parts.slice(0, i).join('/')] ?? []
        const items = entries.slice(0, MAX).map((entry) => ({
          label: entry.name,
          icon: iconOf(entry),
          onSelect: () => (entry.isDir ? revealFolder(entry.path) : open({ kind: 'file', path: entry.path }))
        }))
        return { label: name, icon: i === parts.length - 1 ? icon(fileIcon(name)) : undefined, items: items.length > 0 ? items : undefined }
      })}
    />
  )
}
