import { useEffect } from 'react'
import { Toaster } from 'zjkm-ui/toaster'
import { Workbench } from './layout/Workbench'
import { useStore } from './store'

const KEYS: Record<string, () => void> = {
  b: () => useStore.getState().toggleSideBar(),
  j: () => useStore.getState().togglePanel(),
  '`': () => useStore.getState().showPanel('terminal')
}

export function App() {
  useEffect(() => {
    void window.meicode.workspace.root().then((root) => useStore.setState({ root }))
    const stop = window.meicode.output.onAppend((channel, text) => useStore.getState().appendOutput(channel, text))
    const onKey = (e: KeyboardEvent) => {
      const run = e.ctrlKey && !e.shiftKey && !e.altKey ? KEYS[e.key] : undefined
      if (!run) return
      e.preventDefault()
      run()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      stop()
      window.removeEventListener('keydown', onKey)
    }
  }, [])
  return (
    <>
      <Workbench />
      <Toaster duration={8000} />
    </>
  )
}
