import { useEffect } from 'react'
import { Toaster } from 'zjkm-ui/toaster'
import { matchKeybinding } from './commands'
import { registerDefaultCommands } from './defaultCommands'
import { reconcile } from './editor/actions'
import { SETTINGS_DOC } from './editor/tabs'
import { dirtyKeys, hasDirty, onDirtyChange } from './editor/models'
import { connectContainer } from './container/actions'
import { connectExtensions } from './extensions/load'
import { connectGitHub } from './github/github'
import { connectDebugger } from './debug/actions'
import { connectShare } from './liveshare/share'
import { connectLsp } from './lsp/connect'
import { Workbench } from './layout/Workbench'
import { refreshNotes } from './notes/notes'
import { Palette } from './palette/Palette'
import { refreshGit, refreshGitSoon } from './scm/git'
import { useStore } from './store'
import { workspaceFs } from './workspaceFs'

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
    connectLsp(),
    connectExtensions(),
    connectGitHub(),
    connectDebugger(),
    connectShare(),
    connectContainer(),
    api.output.onAppend((channel, text) => useStore.getState().appendOutput(channel, text)),
    api.settings.onChange((settings) => {
      useStore.setState({ settings })
      reconcile([{ type: 'change', path: SETTINGS_DOC }])
    }),
    api.notes.onChange(() => void refreshNotes()),
    onDirtyChange(() => {
      const dirty = dirtyKeys()
      if (dirty.join('\n') !== useStore.getState().dirty.join('\n')) useStore.setState({ dirty })
    }),
    workspaceFs.onEvent((events) => {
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
