import { useEffect } from 'react'
import { toast, Toaster } from 'zjkm-ui/toaster'
import { baseName, closeActive, cycle, saveActive, split } from './editor/actions'
import { dirtyKeys, diskChanged, hasDirty, onDirtyChange } from './editor/models'
import { Workbench } from './layout/Workbench'
import { useStore } from './store'

const KEYS: Record<string, () => void> = {
  b: () => useStore.getState().toggleSideBar(),
  j: () => useStore.getState().togglePanel(),
  '`': () => useStore.getState().showPanel('terminal'),
  s: () => void saveActive(),
  w: closeActive,
  '\\': split,
  Tab: () => cycle(1)
}

function connect(): () => void {
  const api = window.meicode
  void api.workspace.root().then((root) => useStore.setState({ root }))
  void api.settings.get().then((settings) => useStore.setState({ settings }))
  const onKey = (e: KeyboardEvent) => {
    const run = e.ctrlKey && !e.shiftKey && !e.altKey ? KEYS[e.key] : undefined
    if (!run) return
    e.preventDefault()
    e.stopPropagation()
    run()
  }
  const onUnload = (e: BeforeUnloadEvent) => {
    if (hasDirty()) e.preventDefault()
  }
  // Capture, so Monaco does not see the keys first.
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('beforeunload', onUnload)
  const stops = [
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
      <Toaster duration={8000} />
    </>
  )
}
