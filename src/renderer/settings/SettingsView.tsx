import { type FormEvent, useEffect, useState } from 'react'
import { Button } from '@/components/button'
import { MultiLineTextField } from '@/components/multi-line-text-field'
import { Scrollbar } from '@/components/scrollbar'
import { Search } from '@/components/search'
import { Switch } from '@/components/switch'
import { Table } from '@/components/table'
import { TextInput } from '@/components/text-input'
import { ToggleGroup } from '@/components/toggle-group'
import type { Settings, Snippet } from '../../shared/api'
import { languageIds } from '../../shared/languages'
import { Settings as AiSettings } from '../agent/Settings'
import { allCommands, type Command, keyOf, parseKey } from '../commands'
import { open } from '../editor/actions'
import { errorText } from '../errors'
import { type SettingsSection, useStore } from '../store'
import { toast } from '../ui/toast'
import { Extensions } from './Extensions'
import { setSetting } from './open'
import { checkForUpdates, useUpdates } from './updates'

const SECTIONS: { value: SettingsSection; label: string }[] = [
  { value: 'preferences', label: 'Preferences' },
  { value: 'layout', label: 'Layout' },
  { value: 'shortcuts', label: 'Keyboard Shortcuts' },
  { value: 'snippets', label: 'Snippets' },
  { value: 'ai', label: 'AI Keys' },
  { value: 'permissions', label: 'Permissions' },
  { value: 'updates', label: 'Updates' },
  { value: 'extensions', label: 'Extensions' }
]

export function SettingsView() {
  const section = useStore((s) => s.settingsSection)
  const settings = useStore((s) => s.settings)
  if (!settings) return null
  return (
    <div className="settings-page">
      <nav aria-label="Settings">
        {SECTIONS.map(({ value, label }) => (
          <Button
            key={value}
            size="sm"
            variant={value === section ? 'primary' : 'ghost'}
            className="justify-start"
            aria-current={value === section ? 'page' : undefined}
            onClick={() => useStore.setState({ settingsSection: value })}
          >
            {label}
          </Button>
        ))}
      </nav>
      <div className="column">
        {section === 'ai' ? (
          <AiSettings />
        ) : (
          <Scrollbar key={section} variant="gooey" autoHide label={SECTIONS.find((s) => s.value === section)!.label} className="fill">
            <div className="settings">
              {section === 'preferences' && <Preferences settings={settings} />}
              {section === 'layout' && <Layout density={settings['layout.density']} />}
              {section === 'shortcuts' && <Shortcuts keys={settings.keybindings} />}
              {section === 'snippets' && <Snippets snippets={settings.snippets} />}
              {section === 'permissions' && <Permissions />}
              {section === 'updates' && <Updates />}
              {section === 'extensions' && <Extensions settings={settings} />}
            </div>
          </Scrollbar>
        )}
      </div>
    </div>
  )
}

/** A field that is saved with Enter or by leaving it. `read` gives null for what cannot be saved. */
function Field<T>(props: { label: string; hint?: string; hideLabel?: boolean; placeholder?: string; value: string; read: (text: string) => T | null; error: string; onSave: (value: T) => void }) {
  const { value, read, error, onSave, ...field } = props
  const [text, setText] = useState(value)
  const [wrong, setWrong] = useState(false)
  useEffect(() => {
    setText(value)
    setWrong(false)
  }, [value])
  const save = () => {
    if (text === value) return setWrong(false)
    const next = read(text.trim())
    setWrong(next === null)
    if (next !== null) onSave(next)
  }
  return (
    <TextInput
      {...field}
      value={text}
      onValueChange={setText}
      error={wrong ? error : undefined}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') save()
      }}
    />
  )
}

const size = (max: number) => (text: string) => {
  const n = Number(text)
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null
}

function Preferences({ settings }: { settings: Settings }) {
  const toggle = (key: 'files.autoSave' | 'git.blame.inline', label: string, description: string) => (
    <Switch variant="gooey" label={label} description={description} checked={settings[key]} onCheckedChange={(on) => void setSetting(key, on)} />
  )
  return (
    <>
      {toggle('files.autoSave', 'Autosave', 'Saves files and notes a second after you stop typing.')}
      <Switch
        variant="gooey"
        label="Word wrap"
        description="Breaks long lines at the edge of the editor."
        checked={settings['editor.wordWrap'] === 'on'}
        onCheckedChange={(on) => void setSetting('editor.wordWrap', on ? 'on' : 'off')}
      />
      {toggle('git.blame.inline', 'Inline blame', 'Shows who last changed the line of the cursor.')}
      <Field label="Font size" value={String(settings['editor.fontSize'])} read={size(100)} error="A whole number from 1 to 100" onSave={(n) => void setSetting('editor.fontSize', n)} />
      <Field label="Tab size" value={String(settings['editor.tabSize'])} read={size(16)} error="A whole number from 1 to 16" onSave={(n) => void setSetting('editor.tabSize', n)} />
      <Field
        label="Terminal shell"
        placeholder="PowerShell"
        hint="A program such as cmd.exe, or its full path. New terminals use it."
        value={settings['terminal.shell'] ?? ''}
        read={(text) => ({ shell: text || null })}
        error=""
        onSave={({ shell }) => void setSetting('terminal.shell', shell)}
      />
      <Field
        label="Ollama address"
        value={settings['ai.ollama.url']}
        read={(text) => (/^https?:\/\/[^/]/.test(text) && URL.canParse(text) ? text : null)}
        error="An address that starts with http:// or https://"
        onSave={(url) => void setSetting('ai.ollama.url', url)}
      />
      <div>
        <Button variant="outline" size="sm" onClick={() => open({ kind: 'settings' })}>
          Open settings.json
        </Button>
      </div>
    </>
  )
}

function Layout({ density }: { density: Settings['layout.density'] }) {
  return (
    <>
      <p className="empty">Density: how much room buttons, tabs and lists take.</p>
      <ToggleGroup
        variant="gooey"
        label="Density"
        required
        items={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]}
        value={density}
        onValueChange={(v) => void setSetting('layout.density', v as Settings['layout.density'])}
      />
    </>
  )
}

function Shortcuts({ keys }: { keys: Settings['keybindings'] }) {
  const [filter, setFilter] = useState('')
  const all = allCommands()
  const typed = filter.trim().toLowerCase()
  const rows = all.filter((c) => `${c.title} ${keyOf(c) ?? c.hint ?? ''}`.toLowerCase().includes(typed))
  const set = (id: string, key: string | null | undefined) => {
    const { [id]: _, ...rest } = keys
    void setSetting('keybindings', key === undefined ? rest : { ...rest, [id]: key })
  }
  const shortcut = (c: Command) => {
    const key = keyOf(c) ?? ''
    const twin = key && all.find((x) => x !== c && keyOf(x) === key)
    return (
      <Field
          label={`Shortcut for ${c.title}`}
          hideLabel
          placeholder={c.hint ? `${c.hint} (built in)` : 'None'}
          hint={twin ? `Also: ${twin.title}` : undefined}
          value={key}
          read={(text) => (text === '' ? { key: null } : parseKey(text) ? { key: parseKey(text) } : null)}
          error="Such as Ctrl+Shift+K or F6"
          onSave={({ key: next }) => set(c.id, next === (c.keybinding ?? null) ? undefined : next)}
        />
    )
  }
  return (
    <>
      <p className="empty">Type a shortcut and press Enter. Empty means none.</p>
      <Search variant="gooey" label="Search shortcuts" placeholder="Search shortcuts" value={filter} onValueChange={setFilter} className="max-w-none" />
      <Table
        compact
        label="Keyboard shortcuts"
        rowKey="id"
        rows={rows}
        empty="No command fits"
        columns={[
          { key: 'title', label: 'Command' },
          { key: 'keybinding', label: 'Shortcut', render: shortcut },
          {
            key: 'id',
            label: '',
            align: 'right',
            render: (c: Command) =>
              Object.hasOwn(keys, c.id) && (
                <Button variant="ghost" size="sm" aria-label={`Reset the shortcut for ${c.title}`} onClick={() => set(c.id, undefined)}>
                  Reset
                </Button>
              )
          }
        ]}
      />
    </>
  )
}

const EMPTY = { name: '', prefix: '', language: '', body: '' }

function Snippets({ snippets }: { snippets: Settings['snippets'] }) {
  /** `was`: the name of the snippet that is being changed. */
  const [draft, setDraft] = useState<typeof EMPTY & { was?: string }>(EMPTY)
  const [tried, setTried] = useState(false)
  const name = draft.name.trim()
  const errors = {
    name: !name ? 'Give it a name' : name !== draft.was && Object.hasOwn(snippets, name) ? 'There is one with this name' : undefined,
    prefix: !/^\S+$/.test(draft.prefix.trim()) ? 'One word, which you type to get it' : undefined,
    language: draft.language.trim() && !languageIds().includes(draft.language.trim()) ? `One of: ${languageIds().join(', ')}` : undefined,
    body: !draft.body ? 'Write what it should put in' : undefined
  }
  const without = (gone?: string) => Object.fromEntries(Object.entries(snippets).filter(([n]) => n !== gone))
  const edit = (next: typeof draft) => {
    setDraft(next)
    setTried(false)
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (Object.values(errors).some(Boolean)) return
    const language = draft.language.trim()
    const snippet: Snippet = { prefix: draft.prefix.trim(), body: draft.body, ...(language && { language }) }
    void setSetting('snippets', { ...without(draft.was), [name]: snippet })
    edit(EMPTY)
  }
  const field = (key: 'name' | 'prefix' | 'language', label: string, hint?: string) => (
    <TextInput label={label} hint={hint} value={draft[key]} error={tried ? errors[key] : undefined} onValueChange={(v) => setDraft((d) => ({ ...d, [key]: v }))} />
  )
  return (
    <>
      {Object.entries(snippets).map(([title, s]) => (
        <div key={title} className="settings-row" role="group" aria-label={title}>
          <strong>{title}</strong>
          <span className="settings-command">{s.prefix}</span>
          <small className="text-muted-foreground">{s.language ?? 'every language'}</small>
          <Button variant="ghost" size="sm" onClick={() => edit({ name: title, was: title, prefix: s.prefix, language: s.language ?? '', body: s.body })}>
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              void setSetting('snippets', without(title))
              if (draft.was === title) edit(EMPTY)
            }}
          >
            Remove
          </Button>
        </div>
      ))}
      <form className="flex flex-col gap-3" aria-label="Snippet" onSubmit={onSubmit} noValidate>
        {field('name', 'Name')}
        {field('prefix', 'Prefix', 'Type this in the editor, then Tab.')}
        {field('language', 'Language', 'Such as typescript. Empty means every language.')}
        <MultiLineTextField
          label="Text"
          hint="$1, $2 and $0 are places to jump to with Tab."
          minRows={4}
          maxRows={14}
          value={draft.body}
          error={tried ? errors.body : undefined}
          onValueChange={(body) => setDraft((d) => ({ ...d, body }))}
        />
        <div className="settings-row">
          <Button type="submit">{draft.was ? 'Save Snippet' : 'Add Snippet'}</Button>
          {draft.was && (
            <Button variant="ghost" onClick={() => edit(EMPTY)}>
              Cancel
            </Button>
          )}
        </div>
      </form>
    </>
  )
}

function Permissions() {
  const root = useStore((s) => s.root)
  const [commands, setCommands] = useState<string[]>()
  const failed = (e: unknown) => void toast('Could not change the permissions', { description: errorText(e) })
  const load = () => window.meicode.agent.allowed().then(setCommands, failed)
  useEffect(() => {
    if (root) void load()
  }, [root])
  if (!root) return <p className="empty">Permissions belong to a folder. Open one first.</p>
  return (
    <>
      <p className="empty">The AI asks before it runs a command, except for these, which you always allowed in this folder.</p>
      {commands?.length === 0 && <p>None. It asks every time.</p>}
      {commands?.map((command) => (
        <div key={command} className="settings-row" role="group" aria-label={command}>
          <code className="settings-command">{command}</code>
          <Button variant="outline" size="sm" onClick={() => void window.meicode.agent.forget(command).then(load, failed)}>
            Ask Again
          </Button>
        </div>
      ))}
    </>
  )
}

function Updates() {
  const { checking, info, error } = useUpdates()
  return (
    <>
      <p role="status">
        {checking ? 'Asking GitHub…'
          : error ? `Could not check. ${error}`
          : !info ? 'Meicode asks GitHub for the newest version only when you choose it.'
          : info.latest === null ? `You have ${info.current}. No version has been published yet.`
          : info.newer ? `${info.latest} is available. You have ${info.current}.`
          : `You have the newest version, ${info.current}.`}
      </p>
      <div className="settings-row">
        <Button disabled={checking} onClick={checkForUpdates}>
          Check for Updates
        </Button>
        {info?.newer && (
          <Button variant="outline" onClick={() => void window.open(info.url)}>
            Open Download Page
          </Button>
        )}
      </div>
    </>
  )
}
