import { ArrowLeft, Atom, Database, FileText, FlaskConical, PenTool } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/badge'
import { Button } from '@/components/button'
import { CodeRendering } from '@/components/code-rendering'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { List } from '@/components/list'
import { Search } from '@/components/search'
import { Switch } from '@/components/switch'
import { Tabs } from '@/components/tabs'
import { ToggleGroup } from '@/components/toggle-group'
import { UsageMeter } from '@/components/usage-meter'
import type { FoundSkill, Skill, SkillPreview } from '../../shared/api'
import { errorText } from '../errors'
import { Logo } from '../settings/Extensions'
import { toast } from '../ui/toast'

const PACKS = [
  { id: 'mine', title: 'Yours', has: (s: Skill) => s.source === 'user' },
  { id: 'repo', title: 'This repository', has: (s: Skill) => s.source === 'repo' },
  { id: 'ponytail', title: 'Ponytail', has: (s: Skill) => s.name.startsWith('ponytail:') && s.source === 'bundled' },
  { id: 'superpowers', title: 'Superpowers', has: (s: Skill) => s.name.startsWith('superpowers:') && s.source === 'bundled' }
]
const TOPICS = [
  { value: 'design', label: 'Design', icon: <PenTool /> },
  { value: 'react', label: 'React', icon: <Atom /> },
  { value: 'testing', label: 'Testing', icon: <FlaskConical /> },
  { value: 'docs', label: 'Docs', icon: <FileText /> },
  { value: 'data', label: 'Data', icon: <Database /> }
]
const RISK = { safe: '#22C55E', low: '#22C55E', medium: '#F59E0B', high: '#EF4444', critical: '#EF4444' }

const about = (tokens: number) => `about ${tokens.toLocaleString('en-US')} tokens`

export function Skills() {
  const [skills, setSkills] = useState<Skill[]>([])
  const load = () => window.meicode.skills.list().then(setSkills, (e: unknown) => void toast('Could not read the skills', { description: errorText(e) }))
  useEffect(() => void load(), [])
  return (
    <Tabs
      variant="underline"
      defaultValue="store"
      label="Skills"
      className="skills"
      items={[
        { value: 'installed', label: 'Installed', count: skills.length, content: <Installed skills={skills} setSkills={setSkills} load={load} /> },
        { value: 'store', label: 'Store', content: <Store skills={skills} load={load} /> }
      ]}
    />
  )
}

function Installed({ skills, setSkills, load }: { skills: Skill[]; setSkills: (change: (now: Skill[]) => Skill[]) => void; load: () => Promise<void> }) {
  const [going, setGoing] = useState<Skill>()
  const failed = (e: unknown) => {
    toast('Could not change the skills', { description: errorText(e) })
    return load()
  }
  const always = skills.filter((s) => s.alwaysOn)
  const row = (s: Skill) => (
    <div key={s.name} className="settings-row" role="group" aria-label={s.name}>
      <div className="settings-item">
        <strong>{s.source === 'bundled' ? s.name.slice(s.name.indexOf(':') + 1) : s.name}</strong>
        <small>{s.from ? `${s.from.slice(0, s.from.lastIndexOf('/'))}, ${about(s.tokens)}` : about(s.tokens)}</small>
        <p className="line-clamp-2" title={s.description}>{s.description}</p>
        {s.from && (
          <Button variant="outline" size="sm" className="mt-1.5" onClick={() => setGoing(s)}>
            Remove
          </Button>
        )}
      </div>
      <Switch
        size="sm"
        className="self-start"
        aria-label={s.name}
        checked={s.alwaysOn}
        onCheckedChange={(alwaysOn) => {
          setSkills((now) => now.map((x) => (x.name === s.name ? { ...x, alwaysOn } : x)))
          // Only when it fails: a list from before the next click would flip that switch back.
          window.meicode.skills.setAlwaysOn(s.name, alwaysOn).catch(failed)
        }}
      />
    </div>
  )
  return (
    <>
      <UsageMeter
        title="Sent with every message"
        size="sm"
        usage={[{ id: 'on', label: always.length === 1 ? '1 skill' : `${always.length} skills`, used: always.reduce((n, s) => n + s.tokens, 0), format: about }]}
        action={
          skills.some((s) => s.alwaysOn !== s.byDefault) && (
            <Button variant="outline" size="sm" onClick={() => void window.meicode.skills.reset().then(load, failed)}>
              Only the Recommended
            </Button>
          )
        }
      />
      <p className="empty">The AI loads a skill by itself when it fits. Switch one on to send it with every message instead.</p>
      <List
        defaultValue={['mine', 'repo']}
        sections={PACKS.flatMap(({ id, title, has }) => {
          const own = skills.filter(has)
          const on = own.filter((s) => s.alwaysOn).length
          return own.length ? [{ id, title: on ? `${title}, ${on} on` : title, count: own.length, content: <div className="skill-rows">{own.map(row)}</div> }] : []
        })}
      />
      <ConfirmDialog
        open={going !== undefined}
        onOpenChange={(open) => !open && setGoing(undefined)}
        title={`Remove ${going?.name}?`}
        description="You can install it again from the store."
        confirmLabel="Remove"
        danger
        onConfirm={async () => {
          await window.meicode.skills.remove(going!.name).catch((e: unknown) => Promise.reject(new Error(errorText(e))))
          await load()
        }}
      />
    </>
  )
}

const OwnerLogo = ({ source }: { source: string }) => {
  const owner = source.slice(0, source.indexOf('/'))
  return <Logo name={owner} from={owner} load={() => window.meicode.skills.logo(owner)} />
}

function Store({ skills, load }: { skills: Skill[]; load: () => Promise<void> }) {
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState(TOPICS[0]!.value)
  const [found, setFound] = useState<FoundSkill[]>([])
  const [status, setStatus] = useState('')
  const [open, setOpen] = useState<FoundSkill>()
  const asked = useRef(0)

  const search = async (words: string) => {
    const turn = ++asked.current
    setStatus('Asking skills.sh…')
    try {
      const answer = await window.meicode.skills.search(words)
      if (turn !== asked.current) return
      setFound(answer)
      setStatus(answer.length ? '' : 'Nothing found.')
    } catch (e) {
      if (turn === asked.current) setStatus(`Could not search. ${errorText(e)}`)
    }
  }
  useEffect(() => {
    void search(topic)
    return () => void asked.current++
    // Only what it starts with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const installed = (id: string) => skills.some((s) => s.from === id)
  if (open) return <Preview key={open.id} skill={open} installed={installed(open.id)} load={load} onBack={() => setOpen(undefined)} />
  return (
    <>
      <form
        role="search"
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          if (query.trim().length < 2) return setStatus('Type at least two letters.')
          setTopic('')
          void search(query.trim())
        }}
      >
        <Search label="Search skills" placeholder="Search skills (Enter)" value={query} onValueChange={setQuery} className="max-w-none" />
      </form>
      <ToggleGroup
        label="Topic"
        variant="expand"
        // So that all five fit at the side.
        className="[&_button]:px-2"
        items={TOPICS}
        value={topic}
        onValueChange={(v) => {
          if (!v) return
          setTopic(v as string)
          setQuery('')
          void search(v as string)
        }}
      />
      <p role="status" className="empty">{status}</p>
      <div className="skill-rows">
        {found.map((s) => (
          <div key={s.id} className="settings-row" role="group" aria-label={s.id}>
            <OwnerLogo source={s.source} />
            <div className="settings-item">
              <strong>{s.name}</strong>
              <small>{`${s.source}, ${s.installs.toLocaleString('en-US')} installs`}</small>
            </div>
            <Button variant="outline" size="sm" onClick={() => setOpen(s)}>
              {installed(s.id) ? 'Installed' : 'View'}
            </Button>
          </div>
        ))}
      </div>
    </>
  )
}

/** All of a skill, before it is installed: from then on the AI follows it. */
function Preview({ skill, installed, load, onBack }: { skill: FoundSkill; installed: boolean; load: () => Promise<void>; onBack: () => void }) {
  const [shown, setShown] = useState<SkillPreview | string>()
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let stale = false
    window.meicode.skills.look(skill.id).then((s) => !stale && setShown(s), (e: unknown) => !stale && setShown(`Could not open it. ${errorText(e)}`))
    return () => void (stale = true)
  }, [skill.id])

  const change = async (what: 'install' | 'remove', hash: string) => {
    setBusy(true)
    try {
      await (what === 'install' ? window.meicode.skills.install(skill.id, hash) : window.meicode.skills.remove(skill.name))
      await load()
    } catch (e) {
      toast(`Could not ${what} ${skill.name}`, { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button variant="ghost" size="sm" className="self-start" onClick={onBack}>
        <ArrowLeft /> Store
      </Button>
      <div className="settings-row">
        <OwnerLogo source={skill.source} />
        <div className="settings-item">
          <strong>{skill.name}</strong>
          <small>{`${skill.source}, ${skill.installs.toLocaleString('en-US')} installs`}</small>
        </div>
        {typeof shown === 'object' && (
          <Button variant={installed ? 'outline' : 'primary'} size="sm" disabled={busy} onClick={() => void change(installed ? 'remove' : 'install', shown.hash)}>
            {busy ? 'Working…' : installed ? 'Remove' : 'Install'}
          </Button>
        )}
      </div>
      {typeof shown !== 'object' ? (
        <p role="status" className="empty">{shown ?? 'Opening…'}</p>
      ) : (
        <>
          <p>{shown.description}</p>
          {shown.audits.length > 0 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Safety checks">
              {shown.audits.map(({ by, risk }) => (
                <Badge key={by} variant="soft" size="sm" color={RISK[risk]}>{`${by}: ${risk === 'safe' ? 'safe' : `${risk} risk`}`}</Badge>
              ))}
            </div>
          )}
          <p className="empty">The AI follows this text once it is installed, so read it first. Commands in it still ask before they run.</p>
          {/* As it is written: formatted, it could hide comments. */}
          <CodeRendering code={shown.text} language="markdown" title="SKILL.md" lineNumbers={false} wrap className="[&_code]:grid-cols-[minmax(0,1fr)]" />
          {shown.files.length > 0 && <p className="empty">{`Comes with ${shown.files.join(', ')}.`}</p>}
        </>
      )}
    </>
  )
}
