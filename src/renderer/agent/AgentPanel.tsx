import { useState } from 'react'
import { ModelPicker } from './ModelPicker'
import { useChoice } from './models'
import { Settings } from './Settings'

export default function AgentPanel() {
  const [settings, setSettings] = useState(false)
  const model = useChoice((s) => s.agent)
  return (
    <div className="column agent">
      <header className="view-actions">
        <ModelPicker label="Agent model" value={model} onPick={(agent) => useChoice.setState({ agent })} />
        <button className="push" aria-pressed={settings} aria-label="AI settings" onClick={() => setSettings(!settings)}>
          Settings
        </button>
      </header>
      {settings && <Settings />}
    </div>
  )
}
