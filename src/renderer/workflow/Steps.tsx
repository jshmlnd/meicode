import { useState } from 'react'
import { AnimatedCheckbox } from 'zjkm-ui/animated-checkbox'
import { type Flow, HIDDEN, MAX_COMMAND, MAX_STEPS, type Step } from '../../shared/workflow'
import { Icon } from '../ui/Icon'

type Event = Pick<Step, 'on' | 'into'>

export function Steps({ flow, edit }: { flow: Flow; edit: (change: (f: Flow) => Flow) => void }) {
  const [fresh, setFresh] = useState<number>()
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

  return (
    <>
      <p className="empty">Steps run only for git actions made in meicode.</p>
      {sections.map(([title, event]) => {
        const rows = flow.steps
          .map((step, at) => ({ step, at }))
          .filter(({ step }) => step.on === event.on && step.into === event.into)
        return (
          <section key={title} aria-label={title}>
            <header className="scm-row">
              <strong>{title}</strong>
              {rows.length < MAX_STEPS && (
                <button
                  className="push"
                  title="Add Step"
                  aria-label={`Add step: ${title}`}
                  onClick={() => {
                    setFresh(flow.steps.length)
                    edit((f) => ({ ...f, steps: [...f.steps, { ...event, run: '', required: false }] }))
                  }}
                >
                  <Icon name="add" />
                </button>
              )}
            </header>
            {rows.map(({ step, at }) => (
              <div key={at} className="flow-step">
                <input
                  aria-label="Command"
                  placeholder="npm test"
                  autoFocus={at === fresh}
                  maxLength={MAX_COMMAND}
                  value={step.run}
                  onChange={(e) => change(at, { run: e.target.value.replaceAll(HIDDEN, '') })}
                />
                <button
                  title="Remove Step"
                  aria-label={`Remove step ${step.run}`}
                  onClick={() => edit((f) => ({ ...f, steps: f.steps.filter((_, i) => i !== at) }))}
                >
                  <Icon name="close" />
                </button>
                <AnimatedCheckbox
                  color="var(--accent)"
                  checked={step.required}
                  onChange={(e) => change(at, { required: e.target.checked })}
                >
                  Required
                </AnimatedCheckbox>
              </div>
            ))}
          </section>
        )
      })}
    </>
  )
}
