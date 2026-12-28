import { toast } from '../ui/toast'
import type { FsEvent, SavedAs } from '../../shared/api'
import { errorText } from '../errors'
import { renameFindings } from '../review/state'
import { useStore } from '../store'
import { formatForSave } from './format'
import { affectedBy, dirtyKeys, diskChanged, isConflicted, isDirty, release, renameDocs, save, snapshot } from './models'
import * as tabs from './tabs'

const state = () => useStore.getState()
const setEditor = (editor: tabs.EditorState) => useStore.setState({ editor })
export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
export function docName(doc: string): string {
  if (doc === tabs.SETTINGS_DOC) return 'settings.json'
  if (tabs.isUntitled(doc)) return `Untitled-${baseName(doc)}`
  const note = tabs.noteId(doc)
  return note === null ? baseName(doc) : (state().notes?.items.find((i) => i.id === note)?.text ?? 'Note')
}
const changedWhere = (doc: string) => (tabs.noteId(doc) === null ? 'on disk' : 'in another window')

export function open(tab: tabs.Tab, at?: { line: number; column: number }): void {
  const doc = tabs.docKey(tab)
  if (at && doc) useStore.setState({ reveal: { doc, ...at } })
  setEditor(tabs.openTab(state().editor, state().editor.activeGroup, tab))
}

const previews = (): boolean => !!state().editor.groups.find((g) => g.id === state().editor.activeGroup)?.preview

/** Opens it ready to type in, not as a preview. */
export function openText(tab: tabs.Tab, at?: { line: number; column: number }): void {
  open(tab, at)
  if (previews()) togglePreview()
}

export function openPreview(tab: tabs.Tab): void {
  open(tab)
  if (!previews()) togglePreview()
}

export async function saveDoc(doc: string): Promise<boolean> {
  try {
    await formatForSave(doc)
    if ((await save(doc)) === 'saved') return true
    const answer = await window.meicode.workspace.ask(
      `${docName(doc)} changed ${changedWhere(doc)} since you opened it. Overwrite it with your version?`,
      ['Overwrite', 'Cancel']
    )
    return answer === 0 && (await save(doc, true)) === 'saved'
  } catch (e) {
    toast(`Could not save ${docName(doc)}`, { description: errorText(e) })
    return false
  }
}

export async function saveActive(): Promise<void> {
  const tab = tabs.activeTab(state().editor)
  const doc = tab && tabs.docKey(tab)
  if (doc && tabs.isUntitled(doc)) await saveActiveAs()
  else if (doc) await saveDoc(doc)
}

/** Asks where to write the document. Returns null if it was not written. */
async function writeAs(doc: string): Promise<SavedAs | null> {
  const now = snapshot(doc)
  if (!now) return null
  try {
    const written = await window.meicode.fs.saveAs(tabs.isUntitled(doc) ? `${docName(doc)}.txt` : tabs.noteId(doc) === null ? docName(doc) : 'Note.md', now.text, now.eol, now.bom)
    if (written && tabs.isUntitled(doc)) now.saved()
    return written
  } catch (e) {
    toast(`Could not save ${docName(doc)}`, { description: errorText(e) })
    return null
  }
}

/** The tab goes on with the new file; what was not saved in the old one stays out of it. */
export async function saveActiveAs(): Promise<void> {
  const { activeGroup } = state().editor
  const tab = tabs.activeTab(state().editor)
  const doc = tab && tabs.docKey(tab)
  if (!doc) return
  const written = await writeAs(doc)
  if (!written) return
  const { path, file } = written
  if (path === null) return void toast(`Saved ${file}`, { description: 'It is outside the open folder, so it is not opened here.' })
  reconcile([{ type: 'change', path }])
  if (path === doc) return
  const next: tabs.Tab = { kind: 'file', path }
  if (tab.kind !== 'untitled' && tab.kind !== 'file') return open(next)
  setEditor(tabs.replaceTab(state().editor, activeGroup, tabs.tabKey(tab), next))
  if (!tabs.isDocOpen(state().editor, doc)) release(doc)
}

let lastUntitled = 0
export const newText = (): void => openText({ kind: 'untitled', id: ++lastUntitled })

/** Saves what has a file and no question to answer. */
export async function autosave(): Promise<void> {
  if (!state().settings?.['files.autoSave']) return
  for (const doc of dirtyKeys()) {
    if (doc === tabs.SETTINGS_DOC || tabs.isUntitled(doc) || isConflicted(doc)) continue
    try {
      if ((await save(doc, false, true)) === 'conflict') toast(`${docName(doc)} changed ${changedWhere(doc)}. It was not saved.`)
    } catch (e) {
      toast(`Could not save ${docName(doc)}`, { description: errorText(e) })
    }
  }
}

export async function close(groupId: string, key: string): Promise<void> {
  const tab = state().editor.groups.find((g) => g.id === groupId)?.tabs.find((t) => tabs.tabKey(t) === key)
  if (!tab) return
  const doc = tabs.docKey(tab)
  if (doc && isDirty(doc) && !tabs.isDocOpen(tabs.closeTab(state().editor, groupId, key), doc)) {
    const answer = await window.meicode.workspace.ask(`Save changes to ${docName(doc)}?`, ['Save', "Don't Save", 'Cancel'])
    const saved = async () => (tabs.isUntitled(doc) ? (await writeAs(doc)) !== null : saveDoc(doc))
    if (answer === 2 || (answer === 0 && !(await saved()))) return
    // Something was typed while the file was being saved: ask again.
    if (answer === 0 && isDirty(doc)) return close(groupId, key)
  }
  setEditor(tabs.closeTab(state().editor, groupId, key))
  if (doc && !tabs.isDocOpen(state().editor, doc)) release(doc)
}

export function closeActive(): void {
  const { groups, activeGroup } = state().editor
  const key = groups.find((g) => g.id === activeGroup)?.active
  if (key) void close(activeGroup, key)
}

export const order = (groupId: string, keys: string[]): void => setEditor(tabs.orderTabs(state().editor, groupId, keys))
export const split = (): void => setEditor(tabs.splitRight(state().editor, state().editor.activeGroup))
export function togglePreview(): void {
  if (tabs.canPreview(tabs.activeTab(state().editor))) setEditor(tabs.togglePreview(state().editor))
}
export const cycle = (step: 1 | -1): void => setEditor(tabs.cycleTab(state().editor, step))

export function focusGroup(id: string): void {
  if (state().editor.activeGroup !== id) setEditor({ ...state().editor, activeGroup: id })
}

/** Reloads the open documents that changed outside this window. */
export function reconcile(events: FsEvent[]): void {
  for (const doc of new Set(events.flatMap(affectedBy))) {
    void diskChanged(doc).then((action) => {
      if (action === 'keep-and-warn') toast(`${docName(doc)} changed ${changedWhere(doc)}. Your unsaved edits were kept.`)
    })
  }
}

/** After a file or folder was deleted, its tabs close without asking: the delete was already confirmed. */
export const pathRemoved = (path: string): void =>
  closeTabs((t) => 'path' in t && (t.path === path || t.path.startsWith(path + '/')))

/** Closes tabs without asking, unsaved or not. */
export function closeTabs(isGone: (t: tabs.Tab) => boolean): void {
  for (const g of state().editor.groups) {
    for (const t of g.tabs.filter(isGone)) {
      setEditor(tabs.closeTab(state().editor, g.id, tabs.tabKey(t)))
      const doc = tabs.docKey(t)
      if (doc && !tabs.isDocOpen(state().editor, doc)) release(doc)
    }
  }
}

/** Before renaming onto `to`: closes leftover tabs of deleted files there, unless they hold unsaved edits. */
export function makeRoomFor(to: string): boolean {
  if (dirtyKeys().some((key) => key === to || key.startsWith(to + '/'))) return false
  pathRemoved(to)
  return true
}

/** After a file or folder was renamed on disk, carry its open documents along. */
export function pathRenamed(from: string, to: string): void {
  renameDocs(from, to)
  setEditor(tabs.renamePath(state().editor, from, to))
  renameFindings(from, to)
}
