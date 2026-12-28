import { Braces, CodeXml, LayoutGrid, Palette } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { Avatar } from '@/components/avatar'
import { Button } from '@/components/button'
import { Dropdown } from '@/components/dropdown'
import { Search } from '@/components/search'
import { ToggleGroup } from '@/components/toggle-group'
import type { Extension, FoundExtension, Settings } from '../../shared/api'
import { errorText } from '../errors'
import { themeKey, useExtensions } from '../extensions/state'
import { toast } from '../ui/toast'
import { setSetting } from './open'

const OWN = 'meicode'
const KINDS = [
  { value: 'All', label: 'All', icon: <LayoutGrid /> },
  { value: 'Themes', label: 'Themes', icon: <Palette /> },
  { value: 'Snippets', label: 'Snippets', icon: <Braces /> },
  { value: 'Programming Languages', label: 'Languages', icon: <CodeXml /> }
]

const contents = (e: Extension): string =>
  [
    e.themes.length && 'theme', e.iconThemes.length && 'file icons', e.snippets.length && 'snippets',
    (e.languages.length || e.grammars.length) && 'language'
  ].filter(Boolean).join(', ')

/** Its logo, or its initials where it has none. */
export function Logo({ name, from, load }: { name: string; from: string; load: () => Promise<string | null | undefined> }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    let stale = false
    setSrc(undefined)
    load().then((url) => !stale && setSrc(url ?? undefined), () => {})
    return () => void (stale = true)
    // `from` says what `load` would give.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from])
  return <Avatar name={name} src={src} className="self-start rounded-md" />
}

export function Extensions({ settings }: { settings: Settings }) {
  const { list } = useExtensions()
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('All')
  const [found, setFound] = useState<FoundExtension[]>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState<string>()
  const asked = useRef(0)

  const search = async (words: string, category: string) => {
    const turn = ++asked.current
    setStatus('Asking Open VSX…')
    try {
      const answer = await window.meicode.extensions.search(words.trim(), category === 'All' ? '' : category)
      if (turn !== asked.current) return
      setFound(answer)
      setStatus(answer.length ? '' : 'Nothing found.')
    } catch (e) {
      if (turn === asked.current) setStatus(`Could not search. ${errorText(e)}`)
    }
  }
  useEffect(() => () => void asked.current++, [])

  const change = async (id: string, name: string, what: 'install' | 'remove') => {
    setBusy(id)
    try {
      await window.meicode.extensions[what](id)
      if (what === 'remove') {
        for (const key of ['editor.colorTheme', 'explorer.iconTheme'] as const) if (settings[key]?.startsWith(`${id}/`)) await setSetting(key, null)
      }
    } catch (e) {
      toast(`Could not ${what} ${name}`, { description: errorText(e) })
    } finally {
      setBusy(undefined)
    }
  }

  const choice = (key: 'editor.colorTheme' | 'explorer.iconTheme', label: string, themes: (e: Extension) => { label: string }[]) => {
    const options = [{ value: OWN, label: 'Meicode' }, ...list.flatMap((e) => themes(e).map((t) => ({ value: themeKey(e, t.label), label: t.label, description: e.name })))]
    const value = options.some((o) => o.value === settings[key]) ? settings[key]! : OWN
    return (
      <div className="settings-row">
        <span className="flex-1">{label}</span>
        <Dropdown label={label} options={options} value={value} onValueChange={(v) => void setSetting(key, v === OWN ? null : v)} />
      </div>
    )
  }

  const installed = (id: string) => list.find((e) => e.id === id)
  return (
    <>
      <p className="empty">Themes, file icons, snippets and languages made for VS Code, from Open VSX. Meicode never runs an extension's program.</p>
      {choice('editor.colorTheme', 'Editor theme', (e) => e.themes)}
      {choice('explorer.iconTheme', 'File icons', (e) => e.iconThemes)}
      <h3 className="settings-title">Installed</h3>
      {list.length === 0 && <p className="empty">None.</p>}
      {list.map((e) => (
        <div key={e.id} className="settings-row" role="group" aria-label={e.name}>
          <Logo name={e.name} from={`${e.id}/${e.version}`} load={async () => (e.icon ? (await window.meicode.extensions.images(e.id, [e.icon]))[e.icon] : null)} />
          <div className="settings-item">
            <strong>{e.name}</strong>
            <small>{`${e.version}, ${contents(e)}${e.ignored ? '. It also has parts that Meicode does not use.' : ''}`}</small>
          </div>
          <Button variant="outline" size="sm" disabled={busy !== undefined} onClick={() => void change(e.id, e.name, 'remove')}>
            Remove
          </Button>
        </div>
      ))}
      <h3 className="settings-title">Open VSX</h3>
      <form
        role="search"
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          void search(query, kind)
        }}
      >
        <Search label="Search extensions" placeholder="Search extensions (Enter)" value={query} onValueChange={setQuery} className="max-w-none" />
      </form>
      <ToggleGroup
        label="Kind"
        variant="expand"
        required
        items={KINDS}
        value={kind}
        onValueChange={(v) => {
          setKind(v as string)
          if (found || query.trim()) void search(query, v as string)
        }}
      />
      <p role="status" className="empty">{status}</p>
      {found?.map((e) => {
        const have = installed(e.id)
        const update = have && have.version !== e.version
        return (
          <div key={e.id} className="settings-row" role="group" aria-label={e.name}>
            <Logo name={e.name} from={e.icon ?? ''} load={async () => (e.icon ? window.meicode.extensions.icon(e.icon) : null)} />
            <div className="settings-item">
              <strong>{e.name}</strong>
              <small>{`${e.publisher}, ${e.downloads.toLocaleString()} downloads`}</small>
              <p>{e.description}</p>
            </div>
            <Button variant="outline" size="sm" disabled={busy !== undefined || (have && !update)} onClick={() => void change(e.id, e.name, 'install')}>
              {busy === e.id ? 'Working…' : update ? 'Update' : have ? 'Installed' : 'Install'}
            </Button>
          </div>
        )
      })}
    </>
  )
}
