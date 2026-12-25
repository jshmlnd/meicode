import { TooltipProvider } from 'zjkm-ui-ai-elements/ui/tooltip'
import { Button } from '@/components/button'
import { Chat } from './Chat'
import { ModelPicker } from './ModelPicker'
import { useChoice } from './models'
import { newChat } from './run'
import { Settings } from './Settings'
import { useAgent } from './state'

export default function AgentPanel() {
  const settings = useAgent((s) => s.settings)
  const model = useChoice((s) => s.agent)
  return (
    <TooltipProvider>
      <div className="column agent">
        <header className="view-actions">
          <ModelPicker label="Agent model" value={model} onPick={(agent) => useChoice.setState({ agent })} />
          <Button variant="ghost" size="sm" className="push" aria-label="New chat" onClick={newChat}>
            New
          </Button>
          <Button
            variant={settings ? 'primary' : 'ghost'}
            size="sm"
            aria-pressed={settings}
            aria-label="AI settings"
            onClick={() => useAgent.setState({ settings: !settings })}
          >
            Settings
          </Button>
        </header>
        {settings && <Settings />}
        {/* Hidden, not unmounted, so a half-typed message stays. */}
        <div className="column agent-body" hidden={settings}>
          <Chat />
        </div>
      </div>
    </TooltipProvider>
  )
}
