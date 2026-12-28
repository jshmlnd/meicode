import { TooltipProvider } from 'zjkm-ui-ai-elements/ui/tooltip'
import { ChartNoAxesColumn, History as HistoryIcon, SlidersHorizontal, SquarePen } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/button'
import { Scrollbar } from '@/components/scrollbar'
import { Tooltip } from '@/components/tooltip'
import { Chat } from './Chat'
import { History } from './History'
import { ModelPicker } from './ModelPicker'
import { useChoice } from './models'
import { newChat } from './run'
import { Settings } from './Settings'
import { useAgent } from './state'
import { Usage } from './Usage'

const show = (page: 'settings' | 'history' | 'usage') => useAgent.setState((s) => ({ page: s.page === page ? null : page }))

function Tool({ label, icon, pressed, className, onClick }: { label: string; icon: ReactNode; pressed?: boolean; className?: string; onClick: () => void }) {
  return (
    <Tooltip label={label}>
      <Button variant={pressed ? 'primary' : 'ghost'} size="sm" className={className} aria-label={label} aria-pressed={pressed} onClick={onClick}>
        {icon}
      </Button>
    </Tooltip>
  )
}

export default function AgentPanel() {
  const page = useAgent((s) => s.page)
  const model = useChoice((s) => s.agent)
  return (
    <TooltipProvider>
      <div className="column agent">
        <header className="view-actions">
          <ModelPicker label="Agent model" use="agent" value={model} onPick={(agent) => useChoice.setState({ agent })} />
          <Tool label="New chat" className="push" icon={<SquarePen />} onClick={newChat} />
          <Tool label="Checkpoints" icon={<HistoryIcon />} pressed={page === 'history'} onClick={() => show('history')} />
          <Tool label="Usage" icon={<ChartNoAxesColumn />} pressed={page === 'usage'} onClick={() => show('usage')} />
          <Tool label="AI settings" icon={<SlidersHorizontal />} pressed={page === 'settings'} onClick={() => show('settings')} />
        </header>
        {page === 'settings' && (
          <Scrollbar autoHide label="AI settings" className="fill">
            <Settings />
          </Scrollbar>
        )}
        {page === 'usage' && (
          <Scrollbar autoHide label="Usage" className="fill">
            <Usage />
          </Scrollbar>
        )}
        {page === 'history' && (
          <div className="fill">
            <History />
          </div>
        )}
        {/* Hidden, not unmounted, so a half-typed message stays. */}
        <div className="column agent-body" hidden={page !== null}>
          <Chat />
        </div>
      </div>
    </TooltipProvider>
  )
}
