import type { InspectorSection } from '@/components/inspector'
import { Button } from '@/components/button'
import { Switch } from '@/components/switch'
import { TextInput } from '@/components/text-input'
import { type Flow, HIDDEN, MAX_COMMAND, MAX_STEPS, type Step } from '../../shared/workflow'
import { Icon } from '../ui/Icon'

type Event = Pick<Step, 'on' | 'into'>

/** A section for every moment steps can run at. `fresh`: the step that was just added, which gets the focus. */
export function stepSections(
  flow: Flow,
  edit: (change: (f: Flow) => Flow) => void,
  fresh: number | undefined,
  setFresh: (at: number) => void
): InspectorSection[] {
  const targets = flow.branches
    .map((b) => b.name)
    .filter((n) => flow.edges.some((e) => e.to === n) || flow.steps.some((s) => s.into === n))
  const sections: [string, Event][] = [
    ['Before commit', { on: 'commit' }],
    ['Before push', { on: 'push' }],
    ...targets.map((into): [string, Event] => [`Before merging into ${into}`, { on: 'merge', into }])
  ]
  const change = (at: number, to: Partial<Step>) =>
    edit((f) => ({ ...f, steps: f.steps.map((s, i) => (i === at ? { ...s, ...to } : s)) }))

  return sections.map(([title, event]) => {
    const rows = flow.steps
      .map((step, at) => ({ step, at }))
      .filter(({ step }) => step.on === event.on && step.into === event.into)
    return {
      title,
      action: rows.length < MAX_STEPS && (
        <Button
          variant="ghost"
          size="sm"
          className="w-8 px-0"
          title="Add Step"
          aria-label={`Add step: ${title}`}
          onClick={() => {
            setFresh(flow.steps.length)
            edit((f) => ({ ...f, steps: [...f.steps, { ...event, run: '', required: false }] }))
          }}
        >
          <Icon name="add" />
        </Button>
      ),
      children: rows.length === 0 ? <p className="text-muted-foreground">No steps.</p> : rows.map(({ step, at }) => (
        <div key={at} className="flow-step">
          <TextInput
            label="Command"
            hideLabel
            className="min-w-0 flex-1 font-mono"
            placeholder="npm test"
            autoFocus={at === fresh}
            maxLength={MAX_COMMAND}
            value={step.run}
            onValueChange={(run) => change(at, { run: run.replaceAll(HIDDEN, '') })}
          />
          <Button
            variant="ghost"
            size="sm"
            className="w-8 px-0"
            title="Remove Step"
            aria-label={`Remove step ${step.run}`}
            onClick={() => edit((f) => ({ ...f, steps: f.steps.filter((_, i) => i !== at) }))}
          >
            <Icon name="close" />
          </Button>
          <Switch
            size="sm"
            label="Required"
            className="basis-full"
            checked={step.required}
            onCheckedChange={(required) => change(at, { required })}
          />
        </div>
      ))
    }
  })
}
