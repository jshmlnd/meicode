import { type FormEvent, useEffect, useState } from 'react'
import { AnimatedCheckbox } from 'zjkm-ui/animated-checkbox'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { toast } from 'zjkm-ui/toaster'
import { provider, type ProviderId } from '../../shared/ai'
import type { Skill } from '../../shared/api'
import { errorText } from '../errors'
import { toggleCompletions } from './completions'
import { ModelPicker } from './ModelPicker'
import { useChoice } from './models'

export function Settings() {
  const [providers, setProviders] = useState<{ id: ProviderId; ready: boolean }[]>([])

  useEffect(() => {
    const load = () =>
      window.meicode.ai.providers().then(setProviders, (e: unknown) => void toast('Could not read the keys', { description: errorText(e) }))
    void load()
    return window.meicode.ai.onKeysChange(() => void load())
  }, [])

  return (
    <ThinScrollbar label="AI settings" className="fill">
      <div className="ai-settings">
        <h3>Keys</h3>
        {providers.filter(({ id }) => provider(id).keyHeader).map((p) => <Key key={p.id} {...p} />)}
        <p className="empty">Keys are encrypted on this computer. Ollama needs none; its address is in settings.json.</p>
        <Completions />
        <Skills />
      </div>
    </ThinScrollbar>
  )
}

function Completions() {
  const model = useChoice((s) => s.completions)
  const on = useChoice((s) => s.completionsOn)
  return (
    <>
      <h3>Inline completions</h3>
      <p className="empty">The text around the cursor is sent while you type. A small, fast model fits best.</p>
      <div className="ai-skill">
        <AnimatedCheckbox color="var(--accent)" disabled={!model} checked={on} onChange={() => toggleCompletions()}>
          Complete while typing
        </AnimatedCheckbox>
        <ModelPicker label="Completion model" value={model} onPick={(completions) => useChoice.setState({ completions })} />
      </div>
    </>
  )
}

function Skills() {
  const [skills, setSkills] = useState<Skill[]>([])
  const failed = (e: unknown) => void toast('Could not change the skills', { description: errorText(e) })
  const load = () => window.meicode.skills.list().then(setSkills, failed)
  useEffect(() => void load(), [])
  return (
    <>
      <h3>Skills</h3>
      <p className="empty">The agent loads a skill when it fits. Checked skills are part of every request, and of its cost.</p>
      {skills.map((s) => (
        <div key={s.name} className="ai-skill" title={s.description}>
          <AnimatedCheckbox
            color="var(--accent)"
            aria-label={s.name}
            checked={s.alwaysOn}
            onChange={(e) => {
              const alwaysOn = e.target.checked
              setSkills(skills.map((x) => (x.name === s.name ? { ...x, alwaysOn } : x)))
              // Reading the list again now could undo the next click.
              window.meicode.skills.setAlwaysOn(s.name, alwaysOn).catch((e: unknown) => (failed(e), load()))
            }}
          >
            {s.name}
          </AnimatedCheckbox>
          <small>{s.source === 'bundled' ? '' : s.source === 'user' ? 'yours' : 'this repository'}</small>
        </div>
      ))}
    </>
  )
}

function Key({ id, ready }: { id: ProviderId; ready: boolean }) {
  const { name } = provider(id)
  const [text, setText] = useState('')
  const save = (key: string | null) =>
    window.meicode.ai.setKey(id, key).then(
      () => setText(''),
      (e: unknown) => void toast(`Could not save the ${name} key`, { description: errorText(e) })
    )
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim()) void save(text)
  }
  return (
    <form className="ai-key" role="group" aria-label={name} onSubmit={onSubmit}>
      <span>{name}</span>
      <input
        type="password"
        aria-label={`${name} key`}
        placeholder={ready ? 'Saved' : 'Paste a key'}
        autoComplete="off"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button className="primary">Save</button>
      {ready && (
        <>
          <small>Saved</small>
          <button type="button" className="link" onClick={() => void save(null)}>
            Remove
          </button>
        </>
      )}
    </form>
  )
}
