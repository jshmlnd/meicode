import { type FormEvent, useEffect, useState } from 'react'
import { Button } from '@/components/button'
import { Scrollbar } from '@/components/scrollbar'
import { Switch } from '@/components/switch'
import { TextInput } from '@/components/text-input'
import { toast } from '../ui/toast'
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
    <Scrollbar variant="gooey" autoHide label="AI settings" className="fill">
      <div className="ai-settings">
        <h3>Keys</h3>
        {providers.filter(({ id }) => provider(id).keyHeader).map((p) => <Key key={p.id} {...p} />)}
        <p className="empty">Keys are encrypted on this computer. Ollama needs none; its address is in Settings, under Preferences.</p>
        <Completions />
        <Skills />
      </div>
    </Scrollbar>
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
        <Switch variant="gooey" size="sm" label="Complete while typing" disabled={!model} checked={on} onCheckedChange={toggleCompletions} />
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
      <p className="empty">The agent loads a skill when it fits. Skills that are on are part of every request, and of its cost.</p>
      {skills.map((s) => (
        <div key={s.name} className="ai-skill" title={s.description}>
          <Switch
            variant="gooey"
            size="sm"
            label={s.name}
            checked={s.alwaysOn}
            onCheckedChange={(alwaysOn) => {
              setSkills((now) => now.map((x) => (x.name === s.name ? { ...x, alwaysOn } : x)))
              // Only then: a list from before the next click would flip that switch back.
              window.meicode.skills.setAlwaysOn(s.name, alwaysOn).catch((e: unknown) => {
                failed(e)
                return load()
              })
            }}
          />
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
      <TextInput
        type="password"
        label={`${name} key`}
        hideLabel
        className="min-w-0 flex-1"
        placeholder={ready ? 'Saved' : 'Paste a key'}
        autoComplete="off"
        value={text}
        onValueChange={setText}
      />
      <Button type="submit">Save</Button>
      {ready && (
        <>
          <small>Saved</small>
          <Button variant="ghost" size="sm" onClick={() => void save(null)}>
            Remove
          </Button>
        </>
      )}
    </form>
  )
}
