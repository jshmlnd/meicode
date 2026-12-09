import { create } from 'zustand'
import type { GitStatus, Installed, NotesList, SearchMatch, Settings } from '../shared/api'
import type { Theme } from './extensions/theme'
import type { PaletteState } from './palette/Palette'
import type { EditorState } from './editor/tabs'

export type SideView = 'explorer' | 'search' | 'scm' | 'extensions' | 'github' | 'debug' | 'share'
export type RightTab = 'agent' | 'notes' | 'todo' | 'outline' | 'history'
export type PanelTab = 'problems' | 'output' | 'debug' | 'terminal'

export interface State {
  root: string | null
  sideView: SideView | null
  lastSideView: SideView
  panelOpen: boolean
  panelTab: PanelTab
  output: Record<string, string[]>
  editor: EditorState
  /** Documents with unsaved edits. */
  dirty: readonly string[]
  cursor: { line: number; column: number } | null
  /** Where to put the cursor once this document is showing. */
  reveal: { doc: string; line: number; column: number } | null
  /** The line to show once the diff of this file is open. */
  revealDiff: { path: string; line: number } | null
  settings: Settings | null
  palette: PaletteState | null
  /** Places to list in the Search view. */
  found: { title: string; matches: SearchMatch[] } | null
  git: GitStatus | null
  gitError: string | null
  /** The git command running now. */
  gitBusy: string | null
  /** Goes up whenever git state was re-read, so diffs and blame know to refresh. */
  gitVersion: number
  needsPublish: boolean
  notes: NotesList | null
  notesError: string | null
  extensions: Installed[]
  extensionsError: string | null
  /** The extension's color theme in use. */
  theme: Theme | null
  /** Goes up when file icons change. */
  icons: number
  rightOpen: boolean
  rightTab: RightTab
  toggleSideView(v: SideView): void
  showSideView(v: SideView): void
  toggleSideBar(): void
  togglePanel(): void
  setPanelOpen(open: boolean): void
  showPanel(tab: PanelTab): void
  toggleRight(): void
  setRightOpen(open: boolean): void
  showRight(tab: RightTab): void
  appendOutput(channel: string, text: string): void
}

const MAX_LINES = 5000

export const useStore = create<State>()((set, get) => ({
  root: null,
  sideView: 'explorer',
  lastSideView: 'explorer',
  panelOpen: false,
  panelTab: 'terminal',
  output: {},
  editor: { groups: [{ id: 'g1', tabs: [], active: null }], activeGroup: 'g1' },
  dirty: [],
  cursor: null,
  reveal: null,
  revealDiff: null,
  settings: null,
  palette: null,
  found: null,
  git: null,
  gitError: null,
  gitBusy: null,
  gitVersion: 0,
  needsPublish: false,
  notes: null,
  notesError: null,
  extensions: [],
  extensionsError: null,
  theme: null,
  icons: 0,
  rightOpen: true,
  rightTab: 'todo',

  toggleSideView: (v) => (get().sideView === v ? set({ sideView: null }) : get().showSideView(v)),
  showSideView: (v) => set({ sideView: v, lastSideView: v }),
  toggleSideBar: () => set((s) => ({ sideView: s.sideView ? null : s.lastSideView })),
  togglePanel: () => set((s) => ({ panelOpen: !s.panelOpen })),
  setPanelOpen: (panelOpen) => set({ panelOpen }),
  showPanel: (panelTab) => set({ panelOpen: true, panelTab }),
  toggleRight: () => set((s) => ({ rightOpen: !s.rightOpen })),
  setRightOpen: (rightOpen) => set({ rightOpen }),
  showRight: (rightTab) => set({ rightOpen: true, rightTab }),
  appendOutput: (channel, text) =>
    set((s) => ({
      output: {
        ...s.output,
        [channel]: [...(s.output[channel] ?? []), ...text.replace(/\n$/, '').split('\n')].slice(-MAX_LINES)
      }
    }))
}))
