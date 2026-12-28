import { languageForPath } from '../../shared/languages'
import { mediaType } from '../../shared/media'

export interface DiffVersion { id: number; time: number }
/** oldPath: its name in `base`. */
export interface DiffRange { base: string; head: string; oldPath?: string }
export type Tab =
  | { kind: 'file'; path: string }
  /** With a checkpoint: what changed since then. With a version of Local History: since that one. With a range: between two commits. */
  | { kind: 'diff'; path: string; staged: boolean; checkpoint?: string; version?: DiffVersion; range?: DiffRange }
  /** settings.json as text; 'preferences' is the page for it. */
  | { kind: 'settings' }
  | { kind: 'preferences' }
  | { kind: 'help'; page: HelpPage }
  /** Every TODO of every repository. */
  | { kind: 'board' }
  /** The commits of the branch. */
  | { kind: 'history' }
  /** Text that has no file yet. */
  | { kind: 'untitled'; id: number }
  | { kind: 'note'; id: number }
  | { kind: 'workflow'; path: string }
export type HelpPage = 'documentation' | 'release-notes' | 'license' | 'privacy' | 'about'
export interface Group {
  id: string
  tabs: Tab[]
  active: string | null
  /** What can be previewed in this group shows as a preview: notes, Markdown, JSON, tables and SVG. */
  preview?: boolean
}
export interface EditorState {
  groups: Group[]
  activeGroup: string
}

/** ':' cannot appear in a workspace path, so this never collides with a file. */
export const SETTINGS_DOC = ':settings'
export const noteDoc = (id: number): string => `:note/${id}`
export const noteId = (doc: string): number | null => (doc.startsWith(':note/') ? Number(doc.slice(6)) : null)

export const untitledDoc = (id: number): string => `:untitled/${id}`
export const isUntitled = (doc: string): boolean => doc.startsWith(':untitled/')

export function tabKey(t: Tab): string {
  if (t.kind === 'settings' || t.kind === 'workflow' || t.kind === 'preferences' || t.kind === 'board' || t.kind === 'history') return t.kind
  if (t.kind === 'help') return `help:${t.page}`
  if (t.kind === 'untitled') return `untitled:${t.id}`
  if (t.kind === 'note') return `note:${t.id}`
  if (t.kind === 'diff' && t.version) return `version:${t.version.id}:${t.path}`
  return t.kind === 'file' ? `file:${t.path}` : `diff:${t.range ? `${t.range.base}..${t.range.head}` : (t.checkpoint ?? t.staged)}:${t.path}`
}

/** The document a tab can edit; pages have none, and a staged diff is read-only. */
export function docKey(t: Tab): string | null {
  if (t.kind === 'settings') return SETTINGS_DOC
  if (t.kind === 'note') return noteDoc(t.id)
  if (t.kind === 'untitled') return untitledDoc(t.id)
  if (t.kind === 'preferences' || t.kind === 'help' || t.kind === 'board' || t.kind === 'history') return null
  return t.kind === 'diff' && t.staged ? null : t.path
}

export const isDocOpen = (s: EditorState, doc: string): boolean =>
  s.groups.some((g) => g.tabs.some((t) => docKey(t) === doc))

export const activeTab = (s: EditorState): Tab | undefined => {
  const g = s.groups.find((x) => x.id === s.activeGroup)
  return g?.tabs.find((t) => tabKey(t) === g.active)
}

const updateGroup = (s: EditorState, id: string, change: (g: Group) => Group): EditorState => ({
  ...s,
  groups: s.groups.map((g) => (g.id === id ? change(g) : g))
})

export function openTab(s: EditorState, groupId: string, tab: Tab): EditorState {
  const key = tabKey(tab)
  return {
    ...updateGroup(s, groupId, (g) => ({
      ...g,
      tabs: g.tabs.some((t) => tabKey(t) === key) ? g.tabs : [...g.tabs, tab],
      active: key
    })),
    activeGroup: groupId
  }
}

export function closeTab(s: EditorState, groupId: string, key: string): EditorState {
  const group = s.groups.find((g) => g.id === groupId)
  const at = group?.tabs.findIndex((t) => tabKey(t) === key) ?? -1
  if (!group || at < 0) return s
  const tabs = group.tabs.toSpliced(at, 1)
  if (tabs.length === 0 && s.groups.length > 1) {
    const groups = s.groups.filter((g) => g.id !== groupId)
    const activeGroup = s.activeGroup === groupId ? groups[0]!.id : s.activeGroup
    return { groups, activeGroup }
  }
  const next = tabs[at] ?? tabs[at - 1]
  const active = group.active === key ? (next ? tabKey(next) : null) : group.active
  return updateGroup(s, groupId, (g) => ({ ...g, tabs, active }))
}

/** Puts `next` where a tab was, or shows it if it is open there already. */
export function replaceTab(s: EditorState, groupId: string, key: string, next: Tab): EditorState {
  const to = tabKey(next)
  const group = s.groups.find((g) => g.id === groupId)
  if (!group || key === to) return s
  if (group.tabs.some((t) => tabKey(t) === to)) return openTab(closeTab(s, groupId, key), groupId, next)
  return updateGroup(s, groupId, (g) => ({
    ...g,
    tabs: g.tabs.map((t) => (tabKey(t) === key ? next : t)),
    active: g.active === key ? to : g.active
  }))
}

/** `keys` are the group's tabs in their new order. */
export const orderTabs = (s: EditorState, groupId: string, keys: string[]): EditorState =>
  updateGroup(s, groupId, (g) => ({ ...g, tabs: g.tabs.toSorted((a, b) => keys.indexOf(tabKey(a)) - keys.indexOf(tabKey(b))) }))

export function splitRight(s: EditorState, groupId: string): EditorState {
  const at = s.groups.findIndex((g) => g.id === groupId)
  const tab = s.groups[at]?.tabs.find((t) => tabKey(t) === s.groups[at]!.active)
  if (!tab) return s
  const id = `g${Math.max(...s.groups.map((g) => Number(g.id.slice(1)))) + 1}`
  return { groups: s.groups.toSpliced(at + 1, 0, { id, tabs: [tab], active: tabKey(tab) }), activeGroup: id }
}

const isSvg = (path: string) => /\.svg$/i.test(path)
/** Whether a tab is an image or a video, which has no text to edit. An SVG has, so its picture is a preview. */
export const isMedia = (t: Tab): boolean => t.kind === 'file' && mediaType(t.path) !== null && !isSvg(t.path)

export function previewOf(t: Tab | undefined): 'markdown' | 'json' | 'table' | 'image' | null {
  if (t?.kind === 'note') return 'markdown'
  if (t?.kind !== 'file') return null
  if (/\.(csv|tsv)$/i.test(t.path)) return 'table'
  if (isSvg(t.path)) return 'image'
  const language = languageForPath(t.path)
  return language === 'markdown' || language === 'json' ? language : null
}
export const canPreview = (t: Tab | undefined): boolean => previewOf(t) !== null

export const togglePreview = (s: EditorState): EditorState =>
  updateGroup(s, s.activeGroup, (g) => ({ ...g, preview: !g.preview }))

export function cycleTab(s: EditorState, step: 1 | -1): EditorState {
  const group = s.groups.find((g) => g.id === s.activeGroup)
  if (!group || group.tabs.length === 0) return s
  const at = group.tabs.findIndex((t) => tabKey(t) === group.active)
  const next = group.tabs[(at + step + group.tabs.length) % group.tabs.length]!
  return updateGroup(s, group.id, (g) => ({ ...g, active: tabKey(next) }))
}

/** The new path of `path` after `from` (a file or folder) became `to`. */
export function renamed(path: string, from: string, to: string): string {
  return path === from || path.startsWith(from + '/') ? to + path.slice(from.length) : path
}

export function renamePath(s: EditorState, from: string, to: string): EditorState {
  const change = (t: Tab): Tab => ('path' in t ? { ...t, path: renamed(t.path, from, to) } : t)
  return {
    ...s,
    groups: s.groups.map((g) => {
      const active = g.tabs.find((t) => tabKey(t) === g.active)
      return { ...g, tabs: g.tabs.map(change), active: active ? tabKey(change(active)) : null }
    })
  }
}
