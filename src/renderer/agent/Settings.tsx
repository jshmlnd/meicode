import { useEffect, useState } from 'react'
import { ApiKeyManager } from '@/components/api-key-manager'
import { Button } from '@/components/button'
import { Switch } from '@/components/switch'
import { toast } from '../ui/toast'
import { provider, type ProviderId } from '../../shared/ai'
import type { Skill } from '../../shared/api'
import { errorText } from '../errors'
import { toggleCompletions } from './completions'
import { connect, failed, finishSignIn, signIn, signOut, useCopilot } from './copilot'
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

  const keyed = providers.filter(({ id }) => provider(id).keyHeader)
  return (
    <div className="ai-settings">
      <ApiKeyManager
        variant="compact"
        size="sm"
        title="Keys"
        providers={keyed.map(({ id }) => ({ value: id, label: provider(id).name }))}
        keys={keyed.filter((p) => p.ready).map(({ id }) => ({ id, name: provider(id).name, hint: 'Saved' }))}
        onSave={(id, key) => window.meicode.ai.setKey(id as ProviderId, key).catch((e: unknown) => Promise.reject(new Error(errorText(e))))}
        onRevoke={(id) =>
          window.meicode.ai.setKey(id as ProviderId, null).catch((e: unknown) => void toast('Could not delete the key', { description: errorText(e) }))
        }
      />
      <p className="empty">Keys are encrypted on this computer. Ollama needs none; its address is in Settings, under Preferences.</p>
      <Copilot />
      <Completions />
      <Skills />
    </div>
  )
}

function Copilot() {
  const on = useChoice((s) => s.copilot)
  const { user, code, problem } = useCopilot()
  const [busy, setBusy] = useState<string | null>(null)
  const run = (what: string, title: string, task: () => Promise<unknown>) => {
    setBusy(what)
    void task().catch(failed(title)).finally(() => setBusy(null))
  }
  useEffect(() => {
    if (on) connect().catch(failed('GitHub Copilot did not start'))
  }, [on])
  return (
    <>
      <h3>GitHub Copilot</h3>
      {code ? (
        <>
          <p className="empty">
            Enter this code on GitHub: <strong>{code}</strong>
          </p>
          <Button variant="primary" size="sm" disabled={busy !== null} onClick={() => run('Waiting for GitHub…', 'Could not sign in', finishSignIn)}>
            {busy ?? 'Copy Code and Open GitHub'}
          </Button>
        </>
      ) : user ? (
        <>
          <p className="empty">Signed in as {user}. {problem ?? 'Pick a Copilot model at the top of this panel for chat, and below for completions.'}</p>
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => run('Signing out…', 'Could not sign out', signOut)}>
            Sign Out
          </Button>
        </>
      ) : on && user === undefined ? (
        <p className="empty">Starting…</p>
      ) : (
        <>
          <p className="empty">{problem ?? 'Chat and completions with the GitHub account that has Copilot. The free plan works too.'}</p>
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => run('One moment…', 'Could not sign in', signIn)}>
            {busy ?? 'Sign In'}
          </Button>
        </>
      )}
    </>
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
        <Switch size="sm" label="Complete while typing" disabled={!model} checked={on} onCheckedChange={toggleCompletions} />
        <ModelPicker label="Completion model" use="completions" value={model} onPick={(completions) => useChoice.setState({ completions })} />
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
