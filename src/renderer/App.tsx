import { useEffect } from 'react'
import { Toaster } from '@/components/toast'
import { matchKeybinding, setKeybindings } from './commands'
import { loadBreakpoints, onDebugEvent } from './debug/state'
import { registerDefaultCommands } from './defaultCommands'
import { autosave, reconcile } from './editor/actions'
import { dirtyKeys, hasDirty, onDirtyChange } from './editor/models'
import { connectContainer } from './container/actions'
import { refreshExtensions } from './extensions/state'
import { refreshRecent } from './explorer/recent'
import { connectGitHub } from './github/github'
import { trackFocus } from './layout/menuFocus'
import { Tour } from './layout/Tour'
import { connectLsp } from './lsp/connect'
import { Workbench } from './layout/Workbench'
import { refreshNotes } from './notes/notes'
import { Palette } from './palette/Palette'
import { refreshGit, refreshGitSoon } from './scm/git'
import type { Settings } from '../shared/api'
import { SETTINGS_DOC } from './editor/tabs'
import { checkAtStart } from './settings/updates'
import { useStore } from './store'
import { trackOrigin } from './ui/origin'

const AUTOSAVE_MS = 1000

export function applySettings(settings: Settings): void {
  setKeybindings(settings.keybindings)
  // Everything of MeiUI is measured in rem, so this makes all of it smaller.
  document.documentElement.dataset['density'] = settings['layout.density']
  const before = useStore.getState().settings
  useStore.setState({ settings })
  if (!before || (['editor.colorTheme', 'explorer.iconTheme'] as const).some((key) => before[key] !== settings[key])) void refreshExtensions()
}

function connect(): () => void {
  const api = window.meicode
  void api.workspace.root().then((root) => {
    useStore.setState({ root })
    if (!root) return
    void refreshGit()
    loadBreakpoints()
  })
  void refreshNotes()
  void refreshRecent()
  void api.settings.get().then((settings) => {
    applySettings(settings)
    if (settings['updates.checkAtStart']) void checkAtStart()
  })
  const onKey = (e: KeyboardEvent) => {
    // Keys that are being recorded as a shortcut must not run one.
    if (e.target instanceof Element && e.target.closest('[aria-label^="Recording keys"]')) return
    const command = matchKeybinding(e)
    const inTerminal = e.target instanceof Element && e.target.closest('.terminal-host')
    if (!command || (command.notInTerminal && inTerminal)) return
    e.preventDefault()
    e.stopPropagation()
    command.run()
  }
  const onUnload = (e: BeforeUnloadEvent) => {
    if (hasDirty()) e.preventDefault()
  }
  // Capture, so Monaco does not see the keys first.
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('beforeunload', onUnload)
  const onFocus = () => {
    void refreshNotes()
    void refreshRecent()
    if (!useStore.getState().root) return
    refreshGitSoon()
    // Changes made while another window had focus may have been missed.
    reconcile([{ type: 'change', path: '' }])
  }
  window.addEventListener('focus', onFocus)
  let typing: ReturnType<typeof setTimeout> | undefined
  const onBlur = () => void autosave()
  window.addEventListener('blur', onBlur)
  const stops = [
    registerDefaultCommands(),
    trackFocus(),
    trackOrigin(),
    connectLsp(),
    connectGitHub(),
    connectContainer(),
    api.output.onAppend((channel, text) => useStore.getState().appendOutput(channel, text)),
    api.settings.onChange((settings) => {
      applySettings(settings)
      reconcile([{ type: 'change', path: SETTINGS_DOC }])
      void autosave()
    }),
    api.notes.onChange(() => void refreshNotes()),
    api.debug.onEvent(onDebugEvent),
    api.extensions.onChange(() => void refreshExtensions()),
    onDirtyChange(() => {
      clearTimeout(typing)
      typing = setTimeout(() => void autosave(), AUTOSAVE_MS)
      const dirty = dirtyKeys()
      if (dirty.join('\n') !== useStore.getState().dirty.join('\n')) useStore.setState({ dirty })
    }),
    api.fs.onEvent((events) => {
      refreshGitSoon()
      reconcile(events)
    }),
    () => window.removeEventListener('keydown', onKey, true),
    () => window.removeEventListener('beforeunload', onUnload),
    () => window.removeEventListener('focus', onFocus),
    () => window.removeEventListener('blur', onBlur),
    () => clearTimeout(typing)
  ]
  return () => stops.forEach((stop) => stop())
}

export function App() {
  useEffect(connect, [])
  return (
    <>
      <Workbench />
      <Palette />
      <Tour />
      <Toaster className="bottom-7" />
    </>
  )
}
