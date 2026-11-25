import { toast } from 'zjkm-ui/toaster'
import type { Installed, Settings } from '../../shared/api'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { useStore } from '../store'
import { applyTheme, readTheme } from './theme'

const CHANNEL = 'Extensions'
const say = (text: string) => useStore.getState().appendOutput(CHANNEL, text)
const active = () => useStore.getState().extensions.filter((m) => m.enabled)
const reader = (m: Installed) => (path: string) => window.meicode.extensions.file(m.id, path)
const keyOf = (m: Installed, path: string) => `${m.id}@${m.version}/${path}`

/** What is in use now, so a change elsewhere does not read it again. */
let shown = { theme: '' }

async function syncTheme(name: string | null): Promise<void> {
  const found = active().flatMap((m) => m.uses.themes.filter((t) => t.label === name).map((t) => ({ m, t })))[0]
  const key = found ? keyOf(found.m, found.t.path) : ''
  if (shown.theme === key) {
    if (name && !found && !told.has(name)) missing('color theme', name)
    return
  }
  try {
    const theme = found ? await readTheme(reader(found.m), found.t.path, found.t.uiTheme) : null
    await applyTheme(theme)
    theme?.problems.forEach((p) => say(`${found!.t.label}: ${p}`))
    shown.theme = key
    if (name && !found) missing('color theme', name)
  } catch (e) {
    say(`${name}: ${errorText(e)}`)
    toast(`Could not use the color theme ${name}`, { description: errorText(e) })
  }
}

const told = new Set<string>()
function missing(kind: string, name: string): void {
  told.add(name)
  say(`The ${kind} ${name} is not installed.`)
  toast(`The ${kind} ${name} is not installed.`, { description: "meicode's own is used." })
}

let last: Promise<void> = Promise.resolve()
let listed = false
/** One after the other: a slow older theme must not replace a newer one. */
function sync(): void {
  last = last.then(async () => {
    const { settings } = useStore.getState()
    if (!settings || !listed) return
    await syncTheme(settings['workbench.colorTheme'])
  })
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
  choose('Color theme', 'workbench.colorTheme', 'meicode Dark', active().flatMap((m) => m.uses.themes.map((t) => ({ label: t.label, value: t.label, from: m.name }))))
