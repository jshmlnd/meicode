import { type PanelTab, useStore } from '../store'
import { countProblems, useProblems } from '../lsp/problems'
import { Icon } from '../ui/Icon'
import { DebugConsoleView } from './DebugConsoleView'
import { OutputView } from './OutputView'
import { ProblemsView } from './ProblemsView'
import { TerminalView } from './TerminalView'

const TABS: [PanelTab, string][] = [
  ['problems', 'Problems'],
  ['output', 'Output'],
  ['debug', 'Debug Console'],
  ['terminal', 'Terminal']
]

export function BottomPanel() {
  const tab = useStore((s) => s.panelTab)
  const panelOpen = useStore((s) => s.panelOpen)
  const showPanel = useStore((s) => s.showPanel)
  const togglePanel = useStore((s) => s.togglePanel)
  const { errors, warnings } = countProblems(useProblems())
  return (
    <section className="panel column" aria-label="Panel">
      <header className="panel-tabs" role="tablist">
        {TABS.map(([id, title]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => showPanel(id)}>
            {title}
            {id === 'problems' && errors + warnings > 0 && ` ${errors + warnings}`}
          </button>
        ))}
        <button className="push" aria-label="Close panel" onClick={togglePanel}>
          <Icon name="close" />
        </button>
      </header>
      <div className="panel-body">
        {tab === 'problems' && <ProblemsView />}
        {tab === 'output' && <OutputView />}
        {tab === 'debug' && <DebugConsoleView />}
        <TerminalView visible={tab === 'terminal' && panelOpen} />
      </div>
    </section>
  )
}
