import { useEffect, useState } from 'react'
import symbol from '../../../resources/meicode-logo-kit/svg/meicode-symbol-color-on-dark.svg'
import { TitleBar as Bar } from '@/components/title-bar'
import { Toaster } from '@/components/toast'
import { applySettings } from '../App'
import { useStore } from '../store'
import { TerminalView } from './TerminalView'

/** A window with nothing but terminals. It closes with the last one. */
export function TerminalWindow() {
  const [folder, setFolder] = useState('')
  const [maximized, setMaximized] = useState(false)
  const { window: win, workspace, settings } = window.meicode
  useEffect(() => {
    useStore.setState({ panelOpen: true })
    void workspace.root().then((root) => setFolder(root?.split(/[\\/]/).pop() ?? ''))
    void settings.get().then(applySettings)
    const stops = [
      win.onMaximized(setMaximized),
      settings.onChange(applySettings),
      useStore.subscribe((s) => !s.panelOpen && void win.close())
    ]
    return () => stops.forEach((stop) => stop())
  }, [])
  return (
    <div className="workbench">
      <Bar
        color="var(--title-bar)"
        icon={<img src={symbol} alt="" draggable={false} className="size-6" />}
        title="Terminal"
        subtitle={folder}
        maximized={maximized}
        onMaximizedChange={() => void win.toggleMaximize()}
        onMinimize={() => void win.minimize()}
        onClose={() => void win.close()}
        className="shrink-0"
      />
      <div className="fill">
        <TerminalView visible />
      </div>
      <Toaster />
    </div>
  )
}
