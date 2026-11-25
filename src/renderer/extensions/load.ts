import { toast } from 'zjkm-ui/toaster'
import type { Installed, Settings } from '../../shared/api'
import { errorText } from '../errors'
import { setExtraLanguages } from '../../shared/languages'
import { refreshLanguages } from '../editor/models'
import { setIconTheme } from '../explorer/icons'
import { pick } from '../palette/Palette'
import { useStore } from '../store'
import { grammarsReady } from '../monaco/ready'
import { showGrammars, showLanguages, showSnippets } from './bring'
import { readIconTheme } from './iconTheme'
import type { Grammars } from './languages'
import { applyTheme, parseData, readTheme } from './theme'

const say = (text: string) => useStore.getState().appendOutput('Extensions', text)
const active = () => useStore.getState().extensions.filter((m) => m.enabled)
const reader = (m: Installed) => (path: string) => window.meicode.extensions.file(m.id, path)

/** A setting that names a part of some extension. */
class Choice<T extends { label: string; path: string }> {
  /** What was last shown or tried, so a change elsewhere does not read it again. */
  private last = ''
  private missing = ''

  constructor(
    private kind: string,
    private use: (of: { m: Installed; t: T } | null) => Promise<void>
  ) {}

  async follow(name: string | null, all: { m: Installed; t: T }[], named: (t: T) => string, more = ''): Promise<void> {
    const found = name === null ? undefined : all.find(({ t }) => named(t) === name)
    const gone = name !== null && !found ? name : ''
    if (gone && gone !== this.missing && !useStore.getState().extensionsError) {
      say(`The ${this.kind} ${gone} is not installed.`)
      toast(`The ${this.kind} ${gone} is not installed.`, { description: "meicode's own is used." })
    }
    this.missing = gone
    const key = found ? `${found.m.id}@${found.m.version}/${found.t.path} ${more}` : ''
    if (key === this.last) return
    this.last = key
    try {
      await this.use(found ?? null)
    } catch (e) {
      const label = found?.t.label ?? 'meicode'
      say(`${label}: ${errorText(e)}`)
      toast(`Could not use the ${this.kind} ${label}`, { description: errorText(e) })
    }
  }
}

const themes = () => active().flatMap((m) => m.uses.themes.map((t) => ({ m, t })))
const colorTheme = new Choice<Installed['uses']['themes'][number]>('color theme', async (of) => {
  const theme = of && (await readTheme(reader(of.m), of.t.path, of.t.uiTheme))
  await applyTheme(theme)
  theme?.problems.forEach((p) => say(`${of!.t.label}: ${p}`))
})

const iconThemes = () => active().flatMap((m) => m.uses.iconThemes.map((t) => ({ m, t })))
const isLight = () => useStore.getState().theme?.type === 'light'
const iconTheme = new Choice<Installed['uses']['iconThemes'][number]>('icon theme', async (of) => {
  if (!of) return setIconTheme('', null)
  const { m, t } = of
  const theme = readIconTheme(parseData(await reader(m)(t.path), t.path), t.path, isLight())
  if (!Object.values(theme).some((part) => (part instanceof Map ? part.size : part))) {
    throw new Error('It has no pictures. Icon fonts cannot be shown.')
  }
  setIconTheme(m.id, theme)
})

let editor: Grammars | undefined
async function languages(): Promise<void> {
  const on = active()
  setExtraLanguages(on.flatMap((m) => m.uses.languages))
  if (!editor) return
  await showGrammars(on, editor, say)
  await showLanguages(on, editor, say)
  await showSnippets(on, say)
  refreshLanguages()
}

let last: Promise<void> = Promise.resolve()
let listed = false
/** One after the other: a slow older theme must not replace a newer one. */
function sync(): void {
  last = last.then(async () => {
    const { settings } = useStore.getState()
    if (!settings || !listed) return
    await colorTheme.follow(settings['workbench.colorTheme'], themes(), (t) => t.label)
    await languages()
    await iconTheme.follow(settings['workbench.iconTheme'], iconThemes(), (t) => t.id, String(isLight()))
  }).catch((e: unknown) => say(errorText(e)))
}

async function refresh(): Promise<void> {
  try {
    useStore.setState({ extensions: await window.meicode.extensions.list(), extensionsError: null })
  } catch (e) {
    useStore.setState({ extensions: [], extensionsError: errorText(e) })
  }
  listed = true
  sync()
}

export function connectExtensions(): () => void {
  void refresh()
  void grammarsReady.then((grammars) => {
    editor = grammars
    sync()
  })
  const stops = [
    window.meicode.extensions.onChange(() => void refresh()),
    useStore.subscribe((s, before) => {
      if (s.settings !== before.settings) sync()
    })
  ]
  return () => stops.forEach((stop) => stop())
}

function choose(placeholder: string, key: keyof Settings, own: string, choices: { label: string; value: string; from: string }[]): void {
  const set = (value: string | null) => () =>
    void window.meicode.settings.set(key, value).catch((e) => toast('Could not change the setting', { description: errorText(e) }))
  pick(placeholder, [
    { label: own, detail: 'meicode', run: set(null) },
    ...choices.map(({ label, value, from }) => ({ label, detail: from, run: set(value) }))
  ])
}

export const pickColorTheme = (): void =>
  choose('Color theme', 'workbench.colorTheme', 'meicode Dark', themes().map(({ m, t }) => ({ label: t.label, value: t.label, from: m.name })))

export const pickIconTheme = (): void =>
  choose('File icon theme', 'workbench.iconTheme', 'meicode Icons', iconThemes().map(({ m, t }) => ({ label: t.label, value: t.id, from: m.name })))
