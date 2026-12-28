import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { Blocks, Code, Keyboard, KeyRound, LayoutPanelLeft, RefreshCw, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/button'
import { KeyboardShortcuts } from '@/components/keyboard-shortcuts'
import { MultiLineTextField } from '@/components/multi-line-text-field'
import { type Setting, SettingsPanel, type SettingValue } from '@/components/settings-panel'
import { TextInput } from '@/components/text-input'
import type { Settings, Snippet } from '../../shared/api'
import { languageIds } from '../../shared/languages'
import { Settings as AiSettings } from '../agent/Settings'
import { allCommands, keyOf, parseKey } from '../commands'
import { open } from '../editor/actions'
import { errorText } from '../errors'
import { type SettingsSection, useStore } from '../store'
import { toast } from '../ui/toast'
import { Extensions } from './Extensions'
import { setSetting } from './open'
import { checkForUpdates, useUpdates } from './updates'

const SECTIONS: { id: SettingsSection; title: string; description?: string; icon: ReactNode }[] = [
  { id: 'preferences', title: 'Preferences', icon: <SlidersHorizontal /> },
  { id: 'layout', title: 'Layout', icon: <LayoutPanelLeft /> },
  { id: 'shortcuts', title: 'Keyboard Shortcuts', description: 'Click the keys of a command, then press its new shortcut. Escape cancels.', icon: <Keyboard /> },
  { id: 'snippets', title: 'Snippets', icon: <Code /> },
  { id: 'ai', title: 'AI Keys', icon: <KeyRound /> },
  { id: 'permissions', title: 'Permissions', description: 'The AI asks before it runs a command, except for these, which you always allowed in this folder.', icon: <ShieldCheck /> },
  { id: 'updates', title: 'Updates', icon: <RefreshCw /> },
  { id: 'extensions', title: 'Extensions', icon: <Blocks /> }
]

const FIELDS: Partial<Record<SettingsSection, Setting[]>> = {
  preferences: [
    { type: 'toggle', name: 'files.autoSave', label: 'Autosave', description: 'Saves files and notes a second after you stop typing.' },
    { type: 'toggle', name: 'editor.formatOnSave', label: 'Format on save', description: 'Tidies a file up when you save it. Autosave does not.' },
    { type: 'toggle', name: 'editor.wordWrap', label: 'Word wrap', description: 'Breaks long lines at the edge of the editor.' },
    { type: 'toggle', name: 'git.blame.inline', label: 'Inline blame', description: 'Shows who last changed the line of the cursor.' },
    { type: 'number', name: 'editor.fontSize', label: 'Font size', min: 1, max: 100, unit: 'px' },
    { type: 'number', name: 'editor.tabSize', label: 'Tab size', min: 1, max: 16 },
    { type: 'text', name: 'terminal.shell', label: 'Terminal shell', description: 'A program such as cmd.exe, or its full path. New terminals use it.', placeholder: 'PowerShell' },
    { type: 'text', name: 'ai.ollama.url', label: 'Ollama address' },
    { type: 'text', name: 'github.clientId', label: 'GitHub Client ID', description: 'Of your own OAuth App on GitHub, with Device Flow on. It is needed to sign in to GitHub, and is not a secret.' },
    { type: 'text', name: 'liveshare.server', label: 'LiveShare server', description: 'The wss:// address of your own signaling server. It is needed to share a folder or to join.' },
    { type: 'text', name: 'liveshare.name', label: 'LiveShare name', description: 'What the others see.', placeholder: 'Your Windows user name' }
  ],
  layout: [
    {
      type: 'segments', name: 'layout.density', label: 'Density', description: 'How much room buttons, tabs and lists take.',
      options: [{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]
    }
  ],
  updates: [{ type: 'toggle', name: 'updates.checkAtStart', label: 'Check at start', description: 'Asks GitHub for the newest version when Meicode opens. The bell in the title bar says if there is one.' }]
}

/** The panel knows no empty values, and shows word wrap as a switch. */
const shown = (settings: Settings) =>
  ({ ...settings, 'editor.wordWrap': settings['editor.wordWrap'] === 'on', 'terminal.shell': settings['terminal.shell'] ?? '', 'github.clientId': settings['github.clientId'] ?? '',
    'liveshare.server': settings['liveshare.server'] ?? '', 'liveshare.name': settings['liveshare.name'] ?? '' }) as unknown as Record<string, SettingValue>

function change(name: string, value: SettingValue): Promise<void> {
  if (name === 'editor.wordWrap') return setSetting(name, value ? 'on' : 'off')
  if (name === 'terminal.shell' || name === 'github.clientId' || name === 'liveshare.server' || name === 'liveshare.name') return setSetting(name, String(value).trim() || null)
  return setSetting(name as keyof Settings, value as never)
}

const validate = (name: string, value: SettingValue) =>
  name === 'ai.ollama.url' && !(/^https?:\/\/[^/]/.test(String(value)) && URL.canParse(String(value))) ? 'An address that starts with http:// or https://' : undefined

export function SettingsView() {
  const section = useStore((s) => s.settingsSection)
  const settings = useStore((s) => s.settings)
  if (!settings) return null
  const content: Partial<Record<SettingsSection, ReactNode>> = {
    preferences: (
      <Button variant="outline" size="sm" className="self-start" onClick={() => open({ kind: 'settings' })}>
        Open settings.json
      </Button>
    ),
    shortcuts: <Shortcuts keys={settings.keybindings} />,
    snippets: <Snippets snippets={settings.snippets} />,
    ai: <AiSettings />,
    permissions: <Permissions />,
    updates: <Updates />,
    extensions: <Extensions settings={settings} />
  }
  return (
    <SettingsPanel
      className="settings-page"
      sections={SECTIONS.map(({ id, ...s }) => ({ ...s, settings: FIELDS[id], children: content[id] && <div className="settings">{content[id]}</div> }))}
      value={SECTIONS.find((s) => s.id === section)!.title}
      onValueChange={(title) => useStore.setState({ settingsSection: SECTIONS.find((s) => s.title === title)!.id })}
      values={shown(settings)}
      onChange={change}
      validate={validate}
    />
  )
}

/** What KeyboardShortcuts writes differently from parseKey. */
const RECORDED: Record<string, string> = { '↑': 'ArrowUp', '↓': 'ArrowDown', '←': 'ArrowLeft', '→': 'ArrowRight', Plus: '+' }

function Shortcuts({ keys }: { keys: Settings['keybindings'] }) {
  const all = allCommands()
  const change = (id: string, recorded: string) => {
    const key = recorded && parseKey(recorded.replace(/[↑↓←→]|Plus$/, (k) => RECORDED[k]!))
    if (key === null) return void toast(`${recorded} cannot be a shortcut`, { description: 'It would get in the way of typing. Use Ctrl, Alt or an F key, such as Ctrl+Shift+K or F6.' })
    const { [id]: _, ...rest } = keys
    const own = all.find((c) => c.id === id)!.keybinding ?? ''
    void setSetting('keybindings', key === own ? rest : { ...rest, [id]: key || null })
  }
  return (
    <KeyboardShortcuts
      shortcuts={all.map((c) => {
        const key = keyOf(c) ?? ''
        return { id: c.id, label: c.hint && !key ? `${c.title} (built in: ${c.hint})` : c.title, keys: key, defaultKeys: c.keybinding ?? '' }
      })}
      onChange={change}
    />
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
          : !info ? 'Not checked yet.'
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
