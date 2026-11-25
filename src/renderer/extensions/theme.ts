import type { ITheme } from '@xterm/xterm'
import { parseJsonc } from '../../shared/jsonc'
import { type Contributions, safePath } from '../../shared/manifest'
import { errorText } from '../errors'
import { setEditorTheme } from '../monaco/ready'
import { useStore } from '../store'
import { parsePlist } from './plist'

export interface Theme {
  base: Contributions['themes'][number]['uiTheme']
  type: 'light' | 'dark'
  colors: Record<string, string> // '#rrggbb' or '#rrggbbaa'
  tokenColors: { scope?: string[]; settings: { foreground?: string; fontStyle?: string } }[]
  problems: string[]
}

const MAX_DEPTH = 5
const MAX_RULES = 20_000

type Json = Record<string, unknown>
const object = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})

function hex(v: unknown): string | undefined {
  if (typeof v !== 'string' || !/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return undefined
  const digits = v.slice(1).toLowerCase()
  return `#${digits.length < 6 ? digits.replace(/./g, '$&$&') : digits}`
}

/** A path given in one file of an extension, from its root. */
export const pathFrom = (file: string, path: string): string | null => safePath([...file.split('/').slice(0, -1), path].join('/'))

export function parseData(text: string, path: string): unknown {
  return /^﻿?\s*</.test(text) || /\.(tmtheme|plist)$/i.test(path) ? parsePlist(text) : parseJsonc(text)
}

function rules(list: unknown): Theme['tokenColors'] {
  return (Array.isArray(list) ? list.slice(0, MAX_RULES) : []).flatMap((entry) => {
    const { scope, settings } = object(entry)
    const { foreground, fontStyle } = object(settings)
    const color = hex(foreground)
    const style = typeof fontStyle === 'string' ? fontStyle.split(/\s+/).filter((w) => /^(italic|bold|underline|strikethrough)$/.test(w)).join(' ') : undefined
    if (color === undefined && style === undefined) return []
    const names = typeof scope === 'string' ? scope.split(',') : Array.isArray(scope) ? scope.filter((s) => typeof s === 'string') : undefined
    if (scope !== undefined && !names) return []
    return {
      ...(names ? { scope: names.map((s) => s.trim()).filter(Boolean) } : {}),
      settings: { ...(color === undefined ? {} : { foreground: color }), ...(style === undefined ? {} : { fontStyle: style }) }
    }
  })
}

/** TextMate's names of the few colors its themes have. */
const TEXTMATE = { background: 'editor.background', foreground: 'editor.foreground', caret: 'editorCursor.foreground', selection: 'editor.selectionBackground', lineHighlight: 'editor.lineHighlightBackground' }

/** Throws if the theme itself cannot be read; what it includes may be missing. */
export async function readTheme(read: (path: string) => Promise<string>, path: string, uiTheme: Theme['base']): Promise<Theme> {
  const problems: string[] = []
  const load = async (file: string, depth: number): Promise<Pick<Theme, 'colors' | 'tokenColors'>> => {
    const json = object(parseData(await read(file), file))
    const part = async (given: unknown): Promise<Pick<Theme, 'colors' | 'tokenColors'>> => {
      const none = { colors: {}, tokenColors: [] }
      if (typeof given !== 'string') return none
      const target = pathFrom(file, given)
      try {
        if (!target) throw new Error(`${given} is not a file of it.`)
        if (depth === MAX_DEPTH) throw new Error(`${target} is included too deep.`)
        return await load(target, depth + 1)
      } catch (e) {
        problems.push(errorText(e))
        return none
      }
    }
    const base = await part(json['include'])
    const other = await part(json['tokenColors'])
    const own = Array.isArray(json['tokenColors']) ? json['tokenColors'] : json['settings']
    const global = object(object((Array.isArray(json['settings']) ? json['settings'] : []).find((r) => object(r)['scope'] === undefined))['settings'])
    const colors = [
      ...Object.entries(TEXTMATE).map(([from, to]) => [to, global[from]] as const),
      ...Object.entries(object(json['colors']))
    ].flatMap(([name, color]) => (hex(color) ? [[name, hex(color)!] as const] : []))
    return {
      colors: { ...base.colors, ...other.colors, ...Object.fromEntries(colors) },
      tokenColors: [...base.tokenColors, ...other.tokenColors, ...rules(own)].slice(0, MAX_RULES)
    }
  }
  const { colors, tokenColors } = await load(path, 0)
  // Some are called dark and are light.
  const back = colors['editor.background']
  const light = back ? inkOn(back) === '#000000' : uiTheme === 'vs' || uiTheme === 'hc-light'
  const base = uiTheme.startsWith('hc') ? (light ? 'hc-light' : 'hc-black') : light ? 'vs' : 'vs-dark'
  return { base, type: light ? 'light' : 'dark', colors, tokenColors, problems }
}

const channels = (color: string): number[] => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
const isOpaque = (color: string) => color.length === 7

/** Without transparency, over a background. */
function flat(color: string, over: string): string {
  if (isOpaque(color)) return color
  const alpha = parseInt(color.slice(7), 16) / 255
  const back = channels(over)
  return `#${channels(color).map((c, i) => Math.round(c * alpha + back[i]! * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`
}

function luminance(color: string): number {
  const [r, g, b] = channels(color).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/** How well one color is read on the other, 1 to 21, as WCAG has it. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light! + 0.05) / (dark! + 0.05)
}

const inkOn = (back: string): string => (contrast('#ffffff', back) > contrast('#000000', back) ? '#ffffff' : '#000000')

/** Per variable of styles.css: its dark color there, its light one, and the theme's names for it. */
const WINDOW: [variable: string, dark: string, light: string, names: string[]][] = [
  ['--bg', '#1e1c1e', '#ffffff', ['editor.background']],
  ['--bg-side', '#252526', '#f3f3f3', ['sideBar.background', 'editor.background']],
  ['--bg-raised', '#2d2d30', '#ffffff', ['editorWidget.background', 'dropdown.background', 'input.background']],
  ['--bg-hover', '#2a2d2e', '#e8e8e8', ['list.hoverBackground']],
  ['--bg-active', '#37373d', '#e4e6f1', ['list.inactiveSelectionBackground', 'list.activeSelectionBackground']],
  ['--border', '#3c3c3c', '#d4d4d4', ['panel.border', 'sideBar.border', 'editorGroup.border', 'contrastBorder']],
  ['--fg', '#cccccc', '#333333', ['foreground', 'editor.foreground']],
  ['--fg-muted', '#9d9d9d', '#616161', ['descriptionForeground', 'tab.inactiveForeground']],
  ['--fg-strong', '#ffffff', '#000000', ['list.activeSelectionForeground', 'editor.foreground']],
  ['--accent', '#ff2990', '#005fb8', ['button.background', 'focusBorder', 'textLink.foreground']],
  ['--accent-hover', '#ff5aab', '#004f99', ['button.hoverBackground']],
  ['--on-accent', '#1e1c1e', '#ffffff', ['button.foreground']],
  ['--accent-text', '#ff6cb3', '#005fb8', ['textLink.foreground']],
  ['--added', '#2ea043', '#107c10', ['gitDecoration.addedResourceForeground']],
  ['--modified', '#4fa3ff', '#0451a5', ['gitDecoration.modifiedResourceForeground']],
  ['--deleted', '#f85149', '#c72e0f', ['gitDecoration.deletedResourceForeground']]
]
const READABLE: [text: string, least: number, backs: string[]][] = [
  ['--fg', 4.5, ['--bg', '--bg-side', '--bg-raised']],
  ['--fg-muted', 3, ['--bg', '--bg-side']],
  ['--fg-strong', 4.5, ['--bg', '--bg-side', '--bg-hover', '--bg-active']],
  ['--on-accent', 4.5, ['--accent']],
  ['--accent-text', 4.5, ['--bg', '--bg-side']]
]

/** The colors of the whole window, by CSS variable. */
export function windowColors(theme: Theme): Record<string, string> {
  const v: Record<string, string> = {}
  for (const [variable, dark, light, names] of WINDOW) {
    const own = theme.type === 'light' ? light : dark
    // A color that is not there at all is no choice either.
    const given = names.map((name) => theme.colors[name]).find((c) => c && !(c.length === 9 && c.endsWith('00')))
    const taken = variable === '--accent-hover' || variable === '--accent-text' ? (theme.colors['button.background'] ?? theme.colors['focusBorder'] ?? theme.colors['textLink.foreground']) : undefined
    v[variable] = flat(given ?? taken ?? own, v['--bg'] ?? (theme.type === 'light' ? '#ffffff' : '#000000'))
  }
  // The same text goes on all of these, so none may be dark where the editor is light.
  const ink = inkOn(v['--bg']!)
  for (const back of ['--bg-side', '--bg-raised', '--bg-hover', '--bg-active']) if (contrast(ink, v[back]!) < 4.5) v[back] = v['--bg']!
  for (const [text, least, backs] of READABLE) {
    if (Math.min(...backs.map((back) => contrast(v[text]!, v[back]!))) < least) v[text] = inkOn(v[backs[0]!]!)
  }
  return v
}

/** meicode's own, whatever the window shows now. */
export const OWN = windowColors({ base: 'vs-dark', type: 'dark', colors: {}, tokenColors: [], problems: [] })

const ANSI = ['Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White']
const NAMES = [...ANSI, ...ANSI.map((name) => `Bright${name}`)]
/** xterm's own are made for a dark background. */
const LIGHT = ['#000000', '#cd3131', '#107c10', '#8f6a00', '#0451a5', '#bc05bc', '#0598bc', '#555555', '#666666', '#cd3131', '#128a3f', '#8a7000', '#0451a5', '#bc05bc', '#0598bc', '#767676']

export function terminalColors(theme: Theme | null): ITheme {
  if (!theme) return { background: OWN['--bg'], foreground: OWN['--fg'], cursor: OWN['--accent'] }
  const v = windowColors(theme)
  const { colors } = theme
  const background = flat(colors['terminal.background'] ?? v['--bg']!, v['--bg']!)
  const foreground = flat(colors['terminal.foreground'] ?? v['--fg']!, background)
  const ansi = NAMES.flatMap((name, i) => {
    const color = colors[`terminal.ansi${name}`] ?? (theme.type === 'light' ? LIGHT[i] : undefined)
    return color ? [[name[0]!.toLowerCase() + name.slice(1), color]] : []
  })
  const selectionBackground = colors['terminal.selectionBackground']
  return {
    background,
    foreground: contrast(foreground, background) < 4.5 ? v['--fg'] : foreground,
    cursor: colors['terminalCursor.foreground'] ?? v['--accent'],
    ...(selectionBackground ? { selectionBackground } : theme.type === 'light' ? { selectionBackground: '#add6ff' } : {}),
    ...Object.fromEntries(ansi)
  }
}

/** Null is meicode's own look. */
export async function applyTheme(theme: Theme | null): Promise<void> {
  await setEditorTheme(theme && { ...theme, colors: { ...theme.colors, 'editor.background': windowColors(theme)['--bg']!, 'editor.foreground': theme.colors['editor.foreground'] ?? windowColors(theme)['--fg']! } })
  const { style, dataset } = document.documentElement
  for (const [variable] of WINDOW) style.removeProperty(variable)
  if (theme) {
    for (const [variable, color] of Object.entries(windowColors(theme))) style.setProperty(variable, color)
    dataset['theme'] = theme.type
  } else {
    delete dataset['theme']
  }
  useStore.setState({ theme })
}
