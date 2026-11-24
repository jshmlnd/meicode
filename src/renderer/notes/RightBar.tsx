import { type RightTab, useStore } from '../store'
import { ItemList } from './ItemList'

const TABS: [RightTab, string][] = [
  ['notes', 'Notes'],
  ['todo', 'TODO']
]

export function RightBar() {
  const open = useStore((s) => s.rightOpen)
  const tab = useStore((s) => s.rightTab)
  const show = useStore((s) => s.showRight)
  return (
    // Inert, so Tab cannot reach it while it is collapsed.
    <aside className="right-bar column" aria-label="Notes and TODO" inert={!open}>
      <header className="panel-tabs" role="tablist" aria-label="Notes and TODO">
        {TABS.map(([id, title]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => show(id)}>
            {title}
          </button>
        ))}
      </header>
      {/* Hidden, not unmounted, so each list keeps its state. */}
      <div className="column" hidden={tab !== 'notes'}>
        <ItemList kind="note" />
      </div>
      <div className="column" hidden={tab !== 'todo'}>
        <ItemList kind="todo" />
      </div>
    </aside>
  )
}
