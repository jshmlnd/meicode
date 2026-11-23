import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react'
import { AlertDialog } from 'zjkm-ui/alert-dialog'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { toast } from 'zjkm-ui/toaster'
import type { DirEntry } from '../../shared/api'
import { baseName, makeRoomFor, open, pathRemoved, pathRenamed } from '../editor/actions'
import { activeTab } from '../editor/tabs'
import { errorText } from '../errors'
import { useStore } from '../store'
import { ContextMenu } from '../ui/ContextMenu'
import { Tree, type TreeNode } from '../ui/tree'
import { fileIcon, folderIcon } from './icons'
import { dirsToRefresh, parentDir, sortEntries } from './tree'

type Editing = { kind: 'rename'; path: string } | { kind: 'file' | 'folder'; parent: string }
/** Row id of the input for a new entry; ':' cannot appear in a real path. */
const NEW_ID = ':new'

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)

const ICONS = import.meta.glob<string>('../../../node_modules/material-icon-theme/icons/*.svg', {
  eager: true,
  // Separate files: inlining 1,250 icons would triple the startup script.
  query: '?url&no-inline',
  import: 'default'
})
const iconUrl = (name: string) => ICONS[`../../../node_modules/material-icon-theme/icons/${name}.svg`]!

/** Shows the active file in the tree. */
export function revealActive(): void {
  useStore.getState().showSideView('explorer')
  window.dispatchEvent(new Event('meicode:reveal-active'))
}

export function Explorer() {
  const root = useStore((s) => s.root)!
  const active = useStore((s) => activeTab(s.editor))
  const activePath = active?.kind === 'file' ? active.path : undefined
  const [dirs, setDirs] = useState<Record<string, DirEntry[]>>({})
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [picked, setPicked] = useState<string>()
  const [menu, setMenu] = useState<{ x: number; y: number; node: TreeNode | null }>()
  const [editing, setEditing] = useState<Editing>()
  const [deleting, setDeleting] = useState<string>()
  const loaded = useRef(new Set<string>())

  const load = useCallback(async (dir: string) => {
    loaded.current.add(dir)
    try {
      const entries = sortEntries(await window.meicode.fs.readDir(dir))
      setDirs((d) => ({ ...d, [dir]: entries }))
    } catch {
      // The folder is gone; its parent's refresh removes the row.
      loaded.current.delete(dir)
    }
  }, [])

  const expand = useCallback(
    (dir: string) => {
      setExpanded((s) => new Set(s).add(dir))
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
    const stop = window.meicode.fs.onEvent((events) =>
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

  const startNew = (kind: 'file' | 'folder', parent: string) => {
    if (parent) expand(parent)
    setEditing({ kind, parent })
  }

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
    const { createFile, createDir } = window.meicode.fs
    try {
      const path = await (edit.kind === 'file' ? createFile : createDir)(join(edit.parent, name))
      await Promise.all([...new Set([edit.parent, parentDir(path)])].map(load))
      if (edit.kind === 'file') open({ kind: 'file', path })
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
      pathRenamed(from, await window.meicode.fs.rename(from, to))
      await Promise.all([load(parentDir(from)), load(parentDir(to))])
    } catch (e) {
      toast(`Could not move ${baseName(from)}`, { description: errorText(e) })
    }
  }

  const dropInto = (dragged: string, dir: string) => {
    if (!dragged || parentDir(dragged) === dir || dir === dragged || dir.startsWith(dragged + '/')) return
    void move(dragged, join(dir, baseName(dragged)))
  }

  const remove = async (path: string) => {
    setDeleting(undefined)
    try {
      await window.meicode.fs.trash(path)
      pathRemoved(path)
      await load(parentDir(path))
    } catch (e) {
      toast(`Could not delete ${baseName(path)}`, { description: errorText(e) })
    }
  }

  const toNodes = (dir: string): TreeNode[] => {
    const nodes = (dirs[dir] ?? []).map((e) => ({
      id: e.path,
      name: e.name,
      children: e.isDir ? (expanded.has(e.path) ? toNodes(e.path) : []) : undefined
    }))
    return editing && editing.kind !== 'rename' && editing.parent === dir ? [{ id: NEW_ID, name: '' }, ...nodes] : nodes
  }

  const onKey = (node: TreeNode, e: KeyboardEvent) => {
    if (e.key === 'F2') setEditing({ kind: 'rename', path: node.id })
    else if (e.key === 'Delete') setDeleting(node.id)
    else return
    e.preventDefault()
  }

  const targetDir = menu?.node ? (menu.node.children ? menu.node.id : parentDir(menu.node.id)) : ''
  const menuItems = () => {
    const node = menu?.node
    return [
      { label: 'New File', run: () => startNew('file', targetDir) },
      { label: 'New Folder', run: () => startNew('folder', targetDir) },
      ...(node
        ? [
            { label: 'Rename', keys: 'F2', run: () => setEditing({ kind: 'rename', path: node.id }) },
            { label: 'Delete', keys: 'Del', run: () => setDeleting(node.id) }
          ]
        : []),
      { label: 'Reveal in File Explorer', run: () => void window.meicode.workspace.reveal(node?.id ?? '') }
    ]
  }

  const hasUnsaved =
    deleting !== undefined && useStore.getState().dirty.some((d) => d === deleting || d.startsWith(deleting + '/'))

  return (
    <div
      className="column explorer"
      onContextMenu={(e) => setMenu({ x: e.clientX, y: e.clientY, node: null })}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => dropInto(e.dataTransfer.getData('text/x-tree-id'), '')}
    >
      <header className="view-actions">
        <strong>{root.slice(root.lastIndexOf('\\') + 1)}</strong>
        <button className="push" title="New File" aria-label="New file" onClick={() => startNew('file', '')}>
          +
        </button>
        <button title="New Folder" aria-label="New folder" onClick={() => startNew('folder', '')}>
          🗀
        </button>
      </header>
      <ThinScrollbar label="Files" className="fill">
        <Tree
          label="Files"
          nodes={toNodes('')}
          selected={picked}
          expanded={expanded}
          onToggle={(id, on) =>
            on ? expand(id) : setExpanded((s) => new Set([...s].filter((x) => x !== id)))
          }
          onSelect={(node) => {
            if (node.id === NEW_ID) return
            setPicked(node.id)
            if (!node.children) open({ kind: 'file', path: node.id })
          }}
          onKey={onKey}
          iconFor={(node, open) => iconUrl(node.children ? folderIcon(node.name, open) : fileIcon(node.name))}
          onContextMenu={(node, e) => setMenu({ x: e.clientX, y: e.clientY, node })}
          onDropInto={(dragged, node) => dropInto(dragged, node.children ? node.id : parentDir(node.id))}
          renderName={(node) =>
            node.id === NEW_ID || (editing?.kind === 'rename' && editing.path === node.id) ? (
              <NameInput initial={node.name} onDone={(name) => void finish(name)} />
            ) : null
          }
        />
      </ThinScrollbar>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems()} onClose={() => setMenu(undefined)} />}
      <AlertDialog
        open={deleting !== undefined}
        title={`Move "${baseName(deleting ?? '')}" to the Recycle Bin?`}
        description={
          hasUnsaved ? 'It has unsaved changes, which will be lost.' : 'You can restore it from the Recycle Bin.'
        }
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => void remove(deleting!)}
        onCancel={() => setDeleting(undefined)}
      />
    </div>
  )
}

function NameInput({ initial, onDone }: { initial: string; onDone: (name: string) => void }) {
  const done = useRef(false)
  const finish = (name: string) => {
    // Enter unmounts the input, which fires blur again.
    if (!done.current) onDone(name.trim())
    done.current = true
  }
  return (
    <input
      autoFocus
      aria-label="Name"
      className="name-input"
      defaultValue={initial}
      draggable
      onDragStart={(e) => e.stopPropagation()}
      onFocus={(e) => e.target.setSelectionRange(0, initial.lastIndexOf('.') > 0 ? initial.lastIndexOf('.') : initial.length)}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish('')
      }}
    />
  )
}
