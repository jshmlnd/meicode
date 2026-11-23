import { useEffect } from 'react'
import { toast, Toaster } from 'zjkm-ui/toaster'
import { matchKeybinding } from './commands'
import { registerDefaultCommands } from './defaultCommands'
import { baseName } from './editor/actions'
import { dirtyKeys, diskChanged, hasDirty, onDirtyChange } from './editor/models'
import { Workbench } from './layout/Workbench'
import { Palette } from './palette/Palette'
import { useStore } from './store'

function connect(): () => void {
  const api = window.meicode
  void api.workspace.root().then((root) => useStore.setState({ root }))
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
  const stops = [
    registerDefaultCommands(),
    api.output.onAppend((channel, text) => useStore.getState().appendOutput(channel, text)),
    api.settings.onChange((settings) => useStore.setState({ settings })),
    onDirtyChange(() => {
      const dirty = dirtyKeys()
      if (dirty.join('\n') !== useStore.getState().dirty.join('\n')) useStore.setState({ dirty })
    }),
    api.fs.onEvent((events) => {
      for (const { path } of events) {
        void diskChanged(path).then((action) => {
          if (action === 'keep-and-warn') toast(`${baseName(path)} changed on disk. Your unsaved edits were kept.`)
        })
      }
    }),
    () => window.removeEventListener('keydown', onKey, true),
    () => window.removeEventListener('beforeunload', onUnload)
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
