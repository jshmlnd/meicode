import { useEffect } from 'react'
import { toast, Toaster } from 'zjkm-ui/toaster'
import type { FsEvent } from '../shared/api'
import { matchKeybinding } from './commands'
import { registerDefaultCommands } from './defaultCommands'
import { baseName } from './editor/actions'
import { affectedBy, dirtyKeys, diskChanged, hasDirty, onDirtyChange } from './editor/models'
import { Workbench } from './layout/Workbench'
import { refreshNotes } from './notes/notes'
import { Palette } from './palette/Palette'
import { refreshGit, refreshGitSoon } from './scm/git'
import { useStore } from './store'

function reconcile(events: FsEvent[]): void {
  for (const doc of new Set(events.flatMap(affectedBy))) {
    void diskChanged(doc).then((action) => {
      if (action === 'keep-and-warn') toast(`${baseName(doc)} changed on disk. Your unsaved edits were kept.`)
    })
  }
}

function connect(): () => void {
  const api = window.meicode
  void api.workspace.root().then((root) => {
    useStore.setState({ root })
    if (root) void refreshGit()
  })
  void refreshNotes()
  void api.settings.get().then((settings) => useStore.setState({ settings }))
  const onKey = (e: KeyboardEvent) => {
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
    if (!useStore.getState().root) return
    refreshGitSoon()
    // Changes made while another window had focus may have been missed.
    reconcile([{ type: 'change', path: '' }])
  }
  window.addEventListener('focus', onFocus)
  const stops = [
    registerDefaultCommands(),
    api.output.onAppend((channel, text) => useStore.getState().appendOutput(channel, text)),
    api.settings.onChange((settings) => useStore.setState({ settings })),
    api.notes.onChange(() => void refreshNotes()),
    onDirtyChange(() => {
      const dirty = dirtyKeys()
      if (dirty.join('\n') !== useStore.getState().dirty.join('\n')) useStore.setState({ dirty })
    }),
    api.fs.onEvent((events) => {
      refreshGitSoon()
      reconcile(events)
    }),
    () => window.removeEventListener('keydown', onKey, true),
    () => window.removeEventListener('beforeunload', onUnload),
    () => window.removeEventListener('focus', onFocus)
  ]
  return () => stops.forEach((stop) => stop())
}

export function App() {
  useEffect(connect, [])
  return (
    <>
      <Workbench />
      <Palette />
      <Toaster duration={8000} />
    </>
  )
}
