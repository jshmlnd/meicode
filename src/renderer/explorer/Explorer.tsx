import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/button'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { ContextMenu, type ContextMenuItem } from '@/components/context-menu'
import { FileTree, type FileTreeNode } from '@/components/file-tree'
import { Peek } from '@/components/peek'
import { Scrollbar } from '@/components/scrollbar'
import { Tooltip } from '@/components/tooltip'
import { toast } from '../ui/toast'
import type { DirEntry } from '../../shared/api'
import { mediaType } from '../../shared/media'
import { baseName, makeRoomFor, open, openPreview, openText, pathRemoved, pathRenamed } from '../editor/actions'
import { activeTab, canPreview } from '../editor/tabs'
import { errorText } from '../errors'
import { useExtensions } from '../extensions/state'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { NameInput } from '../ui/NameInput'
import { showHistory } from '../history/history'
import { useGuest, useShare } from '../liveshare/state'
import { workspaceFs } from '../workspaceFs'
import { FolderSwitcher } from './FolderSwitcher'
import { fileIcon, folderIcon, iconUrl } from './icons'
import { MediaPeek } from './MediaPeek'
import { dirsToRefresh, parentDir, sortEntries } from './tree'

type Editing = { kind: 'rename'; path: string } | { kind: 'file' | 'folder'; parent: string }
/** Row id of the input for a new entry; ':' cannot appear in a real path. */
const NEW_ID = ':new'

const icon = (name: string) => <img src={iconUrl(name)} alt="" draggable={false} className="size-4 in-[[aria-selected=true]]:brightness-0" />
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)

/** Shows the active file in the tree. */
export function revealActive(): void {
  useStore.getState().showSideView('explorer')
  window.dispatchEvent(new Event('meicode:reveal-active'))
}

/** Opens a folder in the tree. */
export function revealFolder(path: string): void {
  useStore.getState().showSideView('explorer')
  window.dispatchEvent(new CustomEvent('meicode:reveal-folder', { detail: path }))
}

/** Asks for a name in the tree, and opens the new file. */
export function newFile(): void {
  useStore.getState().showSideView('explorer')
  window.dispatchEvent(new Event('meicode:new-file'))
}

export function Explorer() {
  const active = useStore((s) => activeTab(s.editor))
  const activePath = active?.kind === 'file' ? active.path : undefined
  const [dirs, setDirs] = useState<Record<string, DirEntry[]>>({})
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [picked, setPicked] = useState<string>()
  const [menu, setMenu] = useState<FileTreeNode | null>(null) // what was right-clicked; null is the folder itself
  const [editing, setEditing] = useState<Editing>()
  const [deleting, setDeleting] = useState<string>()
  const icons = useExtensions((s) => s.icons)
  // A guest of a LiveShare session edits the host's files, and nothing else.
  const guest = useGuest()
  const folder = useShare((s) => s.folder)
  const loaded = useRef(new Set<string>())

  const load = useCallback(async (dir: string) => {
    loaded.current.add(dir)
    try {
      const entries = sortEntries(await workspaceFs.readDir(dir))
      setDirs((d) => ({ ...d, [dir]: entries }))
    } catch {
      // The folder is gone; its parent's refresh removes the row.
      loaded.current.delete(dir)
    }
  }, [])

  const expand = useCallback(
    (dir: string) => {
      setExpanded((s) => (s.has(dir) ? s : new Set(s).add(dir)))
      if (!loaded.current.has(dir)) void load(dir)
    },
    [load]
  )

  const reveal = useCallback(
    (path: string) => {
      for (let dir = parentDir(path); dir; dir = parentDir(dir)) expand(dir)
      setPicked(path)
    },
    [expand]
  )

  useEffect(() => {
    void load('')
    const refreshAll = () => loaded.current.forEach((dir) => void load(dir))
    const stop = workspaceFs.onEvent((events) =>
      dirsToRefresh(events, loaded.current).forEach((dir) => void load(dir))
    )
    window.addEventListener('focus', refreshAll)
    return () => {
      stop()
      window.removeEventListener('focus', refreshAll)
    }
  }, [load])

  useEffect(() => {
    if (!activePath) return
    const run = () => reveal(activePath)
    run()
    window.addEventListener('meicode:reveal-active', run)
    return () => window.removeEventListener('meicode:reveal-active', run)
  }, [activePath, reveal])

  useEffect(() => {
    const run = (e: Event) => {
      const path = (e as CustomEvent<string>).detail
      reveal(path)
      expand(path)
    }
    window.addEventListener('meicode:reveal-folder', run)
    return () => window.removeEventListener('meicode:reveal-folder', run)
  }, [reveal, expand])

  const startNew = (kind: 'file' | 'folder', parent: string) => {
    if (parent) expand(parent)
    setEditing({ kind, parent })
  }

  useEffect(() => {
    const run = () => startNew('file', '')
    window.addEventListener('meicode:new-file', run)
    return () => window.removeEventListener('meicode:new-file', run)
  }, [])

  const finish = async (name: string) => {
    const edit = editing
    setEditing(undefined)
    if (!edit || !name) return
    if (edit.kind === 'rename') {
      if (name === baseName(edit.path)) return
      if (/[\\/]/.test(name)) return void toast('A name cannot contain a slash')
      await move(edit.path, join(parentDir(edit.path), name))
      return
    }
    const { createFile, createDir } = workspaceFs
    try {
      const path = await (edit.kind === 'file' ? createFile : createDir)(join(edit.parent, name))
      await Promise.all([...new Set([edit.parent, parentDir(path)])].map(load))
      if (edit.kind === 'file') openText({ kind: 'file', path })
    } catch (e) {
      toast(`Could not create ${name}`, { description: errorText(e) })
    }
  }

  const move = async (from: string, to: string) => {
    if (from.toLowerCase() !== to.toLowerCase() && !makeRoomFor(to)) {
      toast(`Could not move ${baseName(from)}`, { description: `A tab named ${baseName(to)} has unsaved edits. Save or close it first.` })
      return
    }
    try {
      pathRenamed(from, await workspaceFs.rename(from, to))
      await Promise.all([load(parentDir(from)), load(parentDir(to))])
    } catch (e) {
      toast(`Could not move ${baseName(from)}`, { description: errorText(e) })
    }
  }

  const dropInto = (dragged: string, dir: string) => {
    if (guest || !dragged || parentDir(dragged) === dir || dir === dragged || dir.startsWith(dragged + '/')) return
    void move(dragged, join(dir, baseName(dragged)))
  }

  const remove = async (path: string) => {
    setDeleting(undefined)
    try {
      await workspaceFs.trash(path)
      pathRemoved(path)
      await load(parentDir(path))
    } catch (e) {
      toast(`Could not delete ${baseName(path)}`, { description: errorText(e) })
    }
  }

  const input = (name: string) => <NameInput initial={name} onDone={(typed) => void finish(typed)} />
  const toNodes = (dir: string): FileTreeNode[] => {
    const nodes = (dirs[dir] ?? []).map(({ path, name, isDir }): FileTreeNode => {
      const isOpen = expanded.has(path)
      return {
        id: path,
        name,
        children: isDir ? (isOpen ? toNodes(path) : []) : undefined,
        icon: icon(isDir ? folderIcon(name, isOpen) : fileIcon(name)),
        content: editing?.kind === 'rename' && editing.path === path ? input(name) : undefined
      }
    })
    if (!editing || editing.kind === 'rename' || editing.parent !== dir) return nodes
    return [{ id: NEW_ID, name: `New ${editing.kind}`, icon: icon(editing.kind === 'file' ? fileIcon('') : folderIcon('', false)), content: input('') }, ...nodes]
  }

  const nodes = useMemo(() => toNodes(''), [dirs, expanded, editing, icons])
  const peeks = useMemo(() => {
    if (guest) return {}
    const media = Object.values(dirs).flat().filter((e) => !e.isDir && mediaType(e.path) && !(editing?.kind === 'rename' && editing.path === e.path))
    return Object.fromEntries(media.map(({ path, name }) => [path, { title: name, media: <MediaPeek path={path} /> }]))
  }, [dirs, editing, guest])

  const onKey = (node: FileTreeNode, e: KeyboardEvent) => {
    if (guest) return
    if (e.key === 'F2') setEditing({ kind: 'rename', path: node.id })
    else if (e.key === 'Delete') setDeleting(node.id)
    else return
    e.preventDefault()
  }

  const targetDir = menu ? (menu.children ? menu.id : parentDir(menu.id)) : ''
  const menuItems: ContextMenuItem[] = guest ? [] : [
    ...(menu && !menu.children && canPreview({ kind: 'file', path: menu.id })
      ? [{ label: 'Preview', onSelect: () => openPreview({ kind: 'file', path: menu.id }) }, 'separator' as const]
      : []),
    { label: 'New File', onSelect: () => startNew('file', targetDir) },
    { label: 'New Folder', onSelect: () => startNew('folder', targetDir) },
    ...(menu
      ? [
          { label: 'Rename', shortcut: 'F2', onSelect: () => setEditing({ kind: 'rename', path: menu.id }) },
          { label: 'Delete', shortcut: 'Del', danger: true, onSelect: () => setDeleting(menu.id) },
          ...(menu.children ? [] : [{ label: 'Show History', onSelect: () => showHistory(menu.id) }])
        ]
      : []),
    { label: 'Reveal in File Explorer', onSelect: () => void window.meicode.workspace.reveal(menu?.id ?? '') }
  ]

  const hasUnsaved =
    deleting !== undefined && useStore.getState().dirty.some((d) => d === deleting || d.startsWith(deleting + '/'))

  return (
    <div
      className="column explorer"
      // Runs before the row's own handler.
      onContextMenuCapture={() => setMenu(null)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => dropInto(e.dataTransfer.getData('text/x-tree-id'), '')}
    >
      <header className="view-actions">
        {guest ? <strong className="min-w-0 flex-1 truncate font-medium">{folder}</strong> : <FolderSwitcher />}
        {!guest && (
          <>
            <Tooltip label="New file">
              <Button variant="ghost" size="sm" className="w-8 px-0" aria-label="New file" onClick={() => startNew('file', '')}>
                <Icon name="newFile" />
              </Button>
            </Tooltip>
            <Tooltip label="New folder">
              <Button variant="ghost" size="sm" className="w-8 px-0" aria-label="New folder" onClick={() => startNew('folder', '')}>
                <Icon name="newFolder" />
              </Button>
            </Tooltip>
          </>
        )}
      </header>
      <ContextMenu items={menuItems} className="flex min-h-0 flex-1 flex-col">
        <Scrollbar autoHide label="Files" className="fill">
          <Peek items={peeks}>
            <FileTree
              variant="lines"
              className="mx-1 w-auto pb-1"
              nodes={nodes}
              value={picked}
              open={expanded}
              onOpenChange={(id, on) => (on ? expand(id) : setExpanded((s) => new Set([...s].filter((x) => x !== id))))}
              onValueChange={(id, node) => {
                if (id === NEW_ID) return
                setPicked(id)
                if (!node.children) open({ kind: 'file', path: id })
              }}
              onKey={onKey}
              onContextMenu={setMenu}
              onDropInto={(dragged, node) => dropInto(dragged, node.children ? node.id : parentDir(node.id))}
            />
          </Peek>
        </Scrollbar>
      </ContextMenu>
      <ConfirmDialog
        open={deleting !== undefined}
        title={`Move "${baseName(deleting ?? '')}" to the Recycle Bin?`}
        description={
          hasUnsaved ? 'It has unsaved changes, which will be lost.' : 'You can restore it from the Recycle Bin.'
        }
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove(deleting!)}
        onOpenChange={() => setDeleting(undefined)}
      />
    </div>
  )
}
