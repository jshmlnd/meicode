import type { languages } from 'monaco-editor/editor/editor.api'
import { parseJsonc } from '../../shared/jsonc'

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const object = (v: unknown): Json => (isObject(v) ? v : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const texts = (v: unknown): string[] => (typeof v === 'string' ? [v] : list(v).filter((x) => typeof x === 'string'))
const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

type Read = (path: string) => Promise<string>

/** VS Code's names for languages that meicode calls something else. */
const NAMES: Record<string, string> = { javascriptreact: 'jsx', typescriptreact: 'tsx' }
export const languageId = (id: string): string => (Object.hasOwn(NAMES, id) ? NAMES[id]! : id)

/** `path` as written in the file `from`. */
export function near(from: string, path: string): string {
  const parts = from.split('/').slice(0, -1)
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

/** The XML that TextMate themes and grammars are written in. */
function parsePlist(text: string): unknown {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  const value = (e: Element | undefined): unknown => {
    if (!e) return undefined
    const children = [...e.children]
    switch (e.tagName) {
      case 'dict':
        return Object.fromEntries(children.flatMap((c, i) => (c.tagName === 'key' ? [[c.textContent, value(children[i + 1])]] : [])))
      case 'array':
        return children.map(value)
      case 'integer':
      case 'real':
        return Number(e.textContent)
      case 'true':
      case 'false':
        return e.tagName === 'true'
      default:
        return e.textContent
    }
  }
  if (doc.querySelector('parsererror') || doc.documentElement.tagName !== 'plist') throw new Error('It is damaged.')
  return value(doc.documentElement.children[0])
}

const parse = (text: string): Json => {
  const value = /^\s*</.test(text) ? parsePlist(text) : parseJsonc(text)
  if (!isObject(value)) throw new Error('It is damaged.')
  return value
}

const TEXTMATE = [
  ['background', 'editor.background'], ['foreground', 'editor.foreground'], ['caret', 'editorCursor.foreground'],
  ['selection', 'editor.selectionBackground'], ['lineHighlight', 'editor.lineHighlightBackground']
] as const
export interface ColorTheme { type: 'dark' | 'light'; colors: Record<string, string>; settings: { scope?: string[]; settings: Record<string, string> }[] }

export async function readTheme(path: string, read: Read, light: boolean, depth = 0): Promise<ColorTheme> {
  if (depth > 9) throw new Error('It includes itself.')
  const raw = parse(await read(path))
  const rest = (from: unknown) => readTheme(near(path, from as string), read, light, depth + 1)
  const base = typeof raw['include'] === 'string' ? await rest(raw['include']) : undefined
  const rules = typeof raw['tokenColors'] === 'string' ? (await rest(raw['tokenColors'])).settings : list(raw['tokenColors'] ?? raw['settings'])
  // Monaco throws on, or shows red for, a color it cannot read.
  const good = (from: unknown, key: (k: string) => boolean = () => false) =>
    Object.fromEntries(Object.entries(object(from)).filter((e): e is [string, string] => typeof e[1] === 'string' && (HEX.test(e[1]) || key(e[0]))))
  // TextMate themes keep these in the rule for everything.
  const whole = good(rules.filter(isObject).find((rule) => rule['scope'] === undefined)?.['settings'])
  const old = Object.fromEntries(TEXTMATE.flatMap(([key, name]) => (whole[key] ? [[name, whole[key]]] : [])))
  return {
    type: light ? 'light' : 'dark',
    colors: { ...base?.colors, ...old, ...good(raw['colors']) },
    settings: [
      ...(base?.settings ?? []),
      ...rules.filter(isObject).map((rule) => ({
        ...(rule['scope'] !== undefined && { scope: texts(rule['scope']).flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean) }),
        settings: good(rule['settings'], (k) => k === 'fontStyle')
      }))
    ]
  }
}

export function readGrammar(text: string): Json {
  const raw = parse(text)
  if (!Array.isArray(raw['patterns'])) throw new Error('It has no patterns.')
  return { ...raw, repository: object(raw['repository']) }
}

export interface IconTheme {
  file?: string; folder?: string; folderOpen?: string
  fileNames: Map<string, string>; fileExtensions: Map<string, string>; languages: Map<string, string>
  folders: Map<string, string>; foldersOpen: Map<string, string>
}

/** Icons are named by the path of their drawing, in the extension's folder. */
export function readIcons(path: string, text: string): IconTheme {
  const raw = parse(text)
  const definitions = new Map(Object.entries(object(raw['iconDefinitions'])))
  const drawing = (id: unknown): string | undefined => {
    const file = object(definitions.get(id as string))['iconPath']
    return typeof file === 'string' && file ? near(path, file) : undefined
  }
  const map = (key: string, name = (n: string) => n.toLowerCase()) =>
    new Map(Object.entries(object(raw[key])).flatMap(([n, id]) => (drawing(id) ? [[name(n), drawing(id)!] as const] : [])))
  const icons: IconTheme = {
    file: drawing(raw['file']),
    folder: drawing(raw['folder']),
    folderOpen: drawing(raw['folderExpanded']) ?? drawing(raw['folder']),
    fileNames: map('fileNames'),
    fileExtensions: map('fileExtensions', (n) => n.toLowerCase().replace(/^\./, '')),
    languages: map('languageIds', languageId),
    folders: map('folderNames'),
    foldersOpen: map('folderNamesExpanded')
  }
  if (drawingsOf(icons).length === 0) throw new Error('Its icons are a font. Meicode only shows drawings.')
  return icons
}

export const drawingsOf = (icons: IconTheme): string[] => [
  ...new Set([
    ...[icons.file, icons.folder, icons.folderOpen].filter((x) => x !== undefined),
    ...[icons.fileNames, icons.fileExtensions, icons.languages, icons.folders, icons.foldersOpen].flatMap((m) => [...m.values()])
  ])
]

export interface ExtensionSnippet { name: string; prefix: string; body: string; languages: string[] }

/** `language`: what the manifest says; a snippet's own scope comes first. */
export function readSnippets(text: string, language: string): ExtensionSnippet[] {
  return Object.entries(parse(text)).flatMap(([name, raw]) => {
    const { prefix, body, scope } = object(raw)
    const only = typeof scope === 'string' ? scope.split(',').map((s) => s.trim()).filter(Boolean) : language ? [language] : []
    return texts(prefix).filter(Boolean).map((p) => ({ name, prefix: p, body: texts(body).join('\n'), languages: only.map(languageId) }))
  })
}

/** VS Code's language-configuration.json for Monaco. */
export function readRules(text: string): languages.LanguageConfiguration {
  const raw = parse(text)
  const regex = (v: unknown): RegExp | undefined => {
    const { pattern, flags } = typeof v === 'string' ? { pattern: v, flags: '' } : object(v)
    try {
      return typeof pattern === 'string' && pattern ? new RegExp(pattern, typeof flags === 'string' ? flags : '') : undefined
    } catch {
      return undefined
    }
  }
  const pairs = (v: unknown) => list(v).map(texts).filter((p): p is [string, string] => p.length === 2)
  const closing = (v: unknown) =>
    list(v).flatMap((p) => {
      const { open, close, notIn } = Array.isArray(p) ? { open: p[0], close: p[1], notIn: [] } : object(p)
      return typeof open === 'string' && typeof close === 'string' ? [{ open, close, notIn: texts(notIn) }] : []
    })
  const comments = object(raw['comments'])
  const line = isObject(comments['lineComment']) ? comments['lineComment']['comment'] : comments['lineComment']
  const block = texts(comments['blockComment'])
  const indent = object(raw['indentationRules'])
  const [more, less] = [regex(indent['increaseIndentPattern']), regex(indent['decreaseIndentPattern'])]
  const markers = object(object(raw['folding'])['markers'])
  const [start, end] = [regex(markers['start']), regex(markers['end'])]
  const word = regex(raw['wordPattern'])
  // shortcut: onEnterRules are left out; add them if Enter indents badly in some language
  return {
    comments: { ...(typeof line === 'string' && { lineComment: line }), ...(block.length === 2 && { blockComment: block as [string, string] }) },
    ...(raw['brackets'] !== undefined && { brackets: pairs(raw['brackets']) }),
    ...(raw['autoClosingPairs'] !== undefined && { autoClosingPairs: closing(raw['autoClosingPairs']) }),
    ...(raw['surroundingPairs'] !== undefined && { surroundingPairs: closing(raw['surroundingPairs']) }),
    ...(word && { wordPattern: word }),
    ...(more && less && { indentationRules: { increaseIndentPattern: more, decreaseIndentPattern: less } }),
    ...(start && end && { folding: { markers: { start, end } } })
  }
}
