import { Button } from '@/components/button'
import { Tabs } from '@/components/tabs'
import { Tooltip } from '@/components/tooltip'
import { type PanelTab, useStore } from '../store'
import { countProblems, useProblems } from '../lsp/problems'
import { Icon } from '../ui/Icon'
import { morph } from '../ui/morph'
import { DebugConsoleView } from './DebugConsoleView'
import { OutputView } from './OutputView'
import { ProblemsView } from './ProblemsView'
import { TerminalView } from './TerminalView'

// The views are below the tabs, not in them, so terminals live on while another tab is open.
const TABS = [
  { value: 'problems', label: 'Problems', content: null },
  { value: 'output', label: 'Output', content: null },
  { value: 'debug', label: 'Debug Console', content: null },
  { value: 'terminal', label: 'Terminal', content: null }
]

export function BottomPanel() {
  const tab = useStore((s) => s.panelTab)
  const panelOpen = useStore((s) => s.panelOpen)
  const showPanel = useStore((s) => s.showPanel)
  const togglePanel = useStore((s) => s.togglePanel)
  const { errors, warnings } = countProblems(useProblems())
  const found = errors + warnings
  return (
    <section className="panel column" aria-label="Panel" inert={!panelOpen}>
      <header className="panel-tabs">
        <Tabs variant="underline" label="Panel" items={found > 0 ? TABS.map((t) => (t.value === 'problems' ? { ...t, label: `Problems ${found}` } : t)) : TABS} value={tab} onValueChange={(v) => showPanel(v as PanelTab)} className="min-w-0 flex-1" panelClassName="hidden" />
        <Tooltip label="Close panel">
          <Button variant="ghost" size="sm" className="w-8 px-0" aria-label="Close panel" onClick={() => morph(togglePanel)}>
            <Icon name="close" />
          </Button>
        </Tooltip>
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
