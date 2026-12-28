import { lazy, Suspense, useState } from 'react'
import { Tabs } from '@/components/tabs'
import { HistoryList } from '../history/HistoryList'
import { Outline } from '../outline/Outline'
import { type RightTab, useStore } from '../store'
import { ItemList } from './ItemList'

// Large, so it is loaded when first shown.
const AgentPanel = lazy(() => import('../agent/AgentPanel'))

const TABS = [
  { value: 'agent', label: 'AI', content: null },
  { value: 'notes', label: 'Notes', content: null },
  { value: 'todo', label: 'TODO', content: null },
  { value: 'outline', label: 'Outline', content: null },
  { value: 'history', label: 'History', content: null }
]

export function RightBar() {
  const open = useStore((s) => s.rightOpen)
  const tab = useStore((s) => s.rightTab)
  const show = useStore((s) => s.showRight)
  const [agentShown, setAgentShown] = useState(false)
  if (tab === 'agent' && !agentShown) setAgentShown(true)
  return (
    // Inert, so Tab cannot reach it while it is collapsed.
    <aside className="right-bar column" aria-label="AI, Notes and TODO" inert={!open}>
      {/* Ends where the tabs of the editor do. */}
      <header className="shrink-0 pt-1">
        {/* The open tab has the color of what is below it. Narrower tabs than usual, so that all five fit. */}
        <Tabs variant="folder" color="var(--bg-side)" label="AI, Notes and TODO" items={TABS} value={tab} onValueChange={(v) => show(v as RightTab)} className="**:[[role=tab]]:px-2.5" panelClassName="hidden" />
      </header>
      <div className="column rounded-t-xl bg-(--bg-side) pt-2">
        {/* Hidden, not unmounted, so each list keeps its state. */}
        <div className="column" hidden={tab !== 'agent'}>
          <Suspense>{agentShown && <AgentPanel />}</Suspense>
        </div>
        <div className="column" hidden={tab !== 'notes'}>
          <ItemList kind="note" />
        </div>
        <div className="column" hidden={tab !== 'todo'}>
          <ItemList kind="todo" />
        </div>
        <div className="column" hidden={tab !== 'outline'}>
          <Outline />
        </div>
        <div className="column" hidden={tab !== 'history'}>
          <HistoryList />
        </div>
      </div>
    </aside>
  )
}
