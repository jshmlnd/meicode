import { useEffect, useState } from 'react'
import {
  ModelSelector, ModelSelectorContent, ModelSelectorEmpty, ModelSelectorGroup, ModelSelectorInput, ModelSelectorItem,
  ModelSelectorList, ModelSelectorName, ModelSelectorTrigger
} from 'zjkm-ui-ai-elements/model-selector'
import { provider } from '../../shared/ai'
import { listModels, type ModelRef } from './models'

export function ModelPicker(props: { label: string; value: ModelRef | null; onPick: (m: ModelRef) => void }) {
  const { label, value, onPick } = props
  const [open, setOpen] = useState(false)
  const [lists, setLists] = useState<Awaited<ReturnType<typeof listModels>>>()

  useEffect(() => {
    if (!open) return
    let stale = false
    void listModels().then((l) => !stale && setLists(l))
    return () => void (stale = true)
  }, [open])

  return (
    <ModelSelector open={open} onOpenChange={setOpen}>
      <ModelSelectorTrigger asChild>
        <button type="button" className="model-button" aria-label={label} title={value ? `${label}: ${value.id}` : label}>
          {value?.id ?? 'Pick a model'}
        </button>
      </ModelSelectorTrigger>
      <ModelSelectorContent title={label} aria-describedby={undefined}>
        <ModelSelectorInput placeholder="Search models" />
        <ModelSelectorList>
          <ModelSelectorEmpty>{lists ? 'No models. Add a key in the AI settings.' : 'Loading…'}</ModelSelectorEmpty>
          {lists?.map(({ provider: id, models, error }) => (
            <ModelSelectorGroup key={id} heading={provider(id).name}>
              {error && <p className="empty">{error}</p>}
              {models.map((m) => (
                <ModelSelectorItem
                  key={m.id}
                  value={`${id}/${m.id}`}
                  onSelect={() => {
                    onPick(m)
                    setOpen(false)
                  }}
                >
                  <ModelSelectorName>{m.id}</ModelSelectorName>
                </ModelSelectorItem>
              ))}
            </ModelSelectorGroup>
          ))}
        </ModelSelectorList>
      </ModelSelectorContent>
    </ModelSelector>
  )
}
