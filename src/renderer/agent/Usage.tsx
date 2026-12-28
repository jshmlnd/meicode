import { useEffect, useState, useSyncExternalStore } from 'react'
import { Charts } from '@/components/charts'
import { ToggleGroup } from '@/components/toggle-group'
import { UsageMeter } from '@/components/usage-meter'
import { errorText } from '../errors'
import { copilotLimits, type Limits } from './copilot'
import { useChoice } from './models'
import { useAgent } from './state'
import { KEPT_DAYS, onTokens, parseTokens, savedTokens, summary } from './tokens'

const RANGES = [{ value: '7', label: '7 days' }, { value: String(KEPT_DAYS), label: `${KEPT_DAYS} days` }]

export function Usage() {
  const [days, setDays] = useState('7')
  const { rows, models, total } = summary(parseTokens(useSyncExternalStore(onTokens, savedTokens)), Number(days))
  return (
    <div className="usage">
      <CopilotLimits />
      <ToggleGroup label="Days" required items={RANGES} value={days} onValueChange={(v) => setDays(v as string)} className="[&_button]:px-2 [&_button]:text-xs" />
      <Charts
        type="bar"
        stacked
        size="sm"
        height={180}
        title="Token Usage"
        description={`${total.toLocaleString('en-US')} tokens in ${days} days`}
        x="day"
        data={total > 0 ? rows : []}
        series={[{ key: 'input', label: 'Input' }, { key: 'output', label: 'Output' }]}
        color="var(--primary)"
      />
      {models.length > 1 && (
        <Charts type="donut" size="sm" height={150} title="By model" x="model" data={models} series={[{ key: 'tokens', label: 'Tokens' }]} color="var(--primary)" />
      )}
      <p className="empty">Meicode counts what the providers report for chat, reviews and completions. Copilot reports none for completions, and no provider does for an answer that was stopped.</p>
    </div>
  )
}

/** What is left of the Copilot plan. */
function CopilotLimits() {
  const on = useChoice((s) => s.copilot)
  const running = useAgent((s) => s.running)
  const [limits, setLimits] = useState<Limits | string>()
  useEffect(() => {
    if (!on) return
    let stale = false
    copilotLimits().then((l) => !stale && setLimits(l), (e: unknown) => !stale && setLimits(`Could not ask GitHub Copilot. ${errorText(e)}`))
    return () => void (stale = true)
  }, [on, running])
  if (!on) return <p className="empty">Sign in to GitHub Copilot in the AI settings to see here what is left of your plan. Other providers show limits only on their own pages.</p>
  if (!limits) return <p className="empty">Asking GitHub Copilot…</p>
  if (typeof limits === 'string') return <p className="empty">{limits}</p>
  return (
    <UsageMeter
      title="Usage"
      size="sm"
      note={limits.resets && `GitHub Copilot, starts over on ${limits.resets}`}
      usage={limits.usage.map(({ limit, ...one }) => (limit === undefined ? { ...one, format: () => 'Unlimited' } : { ...one, limit, color: 'var(--primary)' }))}
    />
  )
}
