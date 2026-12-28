import { useEffect, useState } from 'react'
import { type AIModel, AIModelPicker } from '@/components/ai-model-picker'
import { provider } from '../../shared/ai'
import { listModels, type ModelRef, type Use } from './models'

type Lists = Awaited<ReturnType<typeof listModels>>

const idOf = (m: ModelRef) => `${m.provider}/${m.id}`
const row = (m: ModelRef): AIModel => ({ id: idOf(m), name: m.name ?? m.id, provider: provider(m.provider).name })
const note = (id: string, name: string, more?: Partial<AIModel>): AIModel => ({ id: `note:${id}`, name, disabled: true, ...more })

export function ModelPicker(props: { label: string; use: Use; value: ModelRef | null; onPick: (m: ModelRef) => void }) {
  const { label, use, value, onPick } = props
  const [opened, setOpened] = useState(0)
  const [lists, setLists] = useState<Lists>()

  useEffect(() => {
    if (opened === 0) return
    let stale = false
    void listModels(use).then((l) => !stale && setLists(l))
    return () => void (stale = true)
  }, [opened, use])

  const found = lists?.flatMap((l) => l.models) ?? []
  const models = [
    // The chosen one shows before the lists are read, and when its provider cannot be reached.
    ...(value && !found.some((m) => idOf(m) === idOf(value)) ? [row(value)] : []),
    ...found.map(row),
    ...(lists ?? []).flatMap((l) => (l.error ? [note(l.provider, l.error, { provider: provider(l.provider).name })] : []))
  ]
  if (!lists) models.push(note('loading', 'Loading…'))
  else if (models.length === 0) models.push(note('none', 'No models. Add a key or sign in to Copilot in the AI settings.'))

  return (
    // The picker does not say when it opens, and the providers are asked only then.
    <div className="min-w-0" onClickCapture={(e) => e.currentTarget.contains(e.target as Node) && setOpened((n) => n + 1)}>
      <AIModelPicker
        label={label}
        className={use === 'agent' ? 'h-8 gap-1.5 px-2 text-xs' : undefined}
        models={models}
        value={value ? idOf(value) : ''}
        onValueChange={(id) => {
          const picked = found.find((m) => idOf(m) === id)
          if (picked) onPick(picked)
        }}
      />
    </div>
  )
}
