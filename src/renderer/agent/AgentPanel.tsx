import { TooltipProvider } from 'zjkm-ui-ai-elements/ui/tooltip'
import { ChartNoAxesColumn, GraduationCap, History as HistoryIcon, SlidersHorizontal, SquarePen } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/button'
import { Scrollbar } from '@/components/scrollbar'
import { Tooltip } from '@/components/tooltip'
import { asked, Chat } from './Chat'
import { History } from './History'
import { newChat } from './run'
import { Settings } from './Settings'
import { Skills } from './Skills'
import { useAgent } from './state'
import { Usage } from './Usage'

const show = (page: 'settings' | 'history' | 'usage' | 'skills') => useAgent.setState((s) => ({ page: s.page === page ? null : page }))

function Tool({ label, icon, pressed, className, onClick }: { label: string; icon: ReactNode; pressed?: boolean; className?: string; onClick: () => void }) {
  return (
    <Tooltip label={label}>
      <Button variant={pressed ? 'primary' : 'ghost'} size="sm" className={className} aria-label={label} aria-pressed={pressed} onClick={onClick}>
        {icon}
      </Button>
    </Tooltip>
  )
}

const PAGES = { settings: 'AI settings', history: 'Checkpoints', usage: 'Usage', skills: 'Skills' }

/** The page, or what the chat began with. */
function Title() {
  const title = useAgent((s) => (s.page ? PAGES[s.page] : (s.messages[0] && asked(s.messages[0])) || 'New chat'))
  return <h2 className="agent-title" title={title}>{title}</h2>
}

export default function AgentPanel() {
  const page = useAgent((s) => s.page)
  return (
    <TooltipProvider>
      <div className="column agent">
        <header className="view-actions">
          <Title />
          <Tool label="New chat" icon={<SquarePen />} onClick={newChat} />
          <Tool label="Checkpoints" icon={<HistoryIcon />} pressed={page === 'history'} onClick={() => show('history')} />
          <Tool label="Skills" icon={<GraduationCap />} pressed={page === 'skills'} onClick={() => show('skills')} />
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
        {page === 'skills' && (
          <Scrollbar autoHide label="Skills" className="fill">
            <Skills />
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
