import { LANGUAGE_IDS } from './languages'

export interface Contributions {
  themes: { label: string; uiTheme: 'vs' | 'vs-dark' | 'hc-black' | 'hc-light'; path: string }[]
  iconThemes: { id: string; label: string; path: string }[]
  snippets: { language: string; path: string }[]
  grammars: { language?: string; scopeName: string; path: string; injectTo?: string[]; embeddedLanguages?: Record<string, string> }[]
  languages: { id: string; extensions: string[]; filenames: string[]; configuration?: string }[]
}
export interface Manifest {
  id: string // publisher.name
  version: string
  name: string
  description: string
  license?: string
  uses: Contributions
  loaded: string[]
  ignored: string[]
}

const MAX = 500
const ID = /^[a-z0-9][a-z0-9-]{0,99}$/i
const VERSION = /^\w[\w.+-]{0,99}$/
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)\s*(\.|$)/i
const HARMLESS = /\.(json|jsonc|tmlanguage|tmtheme|plist|code-snippets|svg|png|jpe?g|gif|webp|md|txt)$|(^|\/)(licen[sc]e|notice|readme)[^./]*$/i
const DATA = /\.(json|jsonc|tmlanguage|tmtheme|plist|code-snippets)$/i

export const isHarmless = (path: string): boolean => HARMLESS.test(path)
export const isExtensionId = (id: string): boolean => id.split('.').length === 2 && id.split('.').every((part) => ID.test(part))
// Windows drops dots at the end of a name.
export const isVersion = (v: unknown): v is string => typeof v === 'string' && VERSION.test(v) && !v.endsWith('.')

/** VS Code's name of a language, as meicode calls it. */
export const ownLanguage = (id: string): string => (id === 'javascriptreact' ? 'jsx' : id === 'typescriptreact' ? 'tsx' : id)

/** A path inside an extension; null if it leaves it or Windows would take it for something else. */
export function safePath(path: string): string | null {
  if (typeof path !== 'string' || path.length > 250) return null
  const parts: string[] = []
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (part === '.') continue
    if (part === '..') {
      if (!parts.pop()) return null
      continue
    }
    // eslint-disable-next-line no-control-regex
    if (!part || /[:*?"<>|\x00-\x1f]|[. ]$/.test(part) || RESERVED.test(part)) return null
    parts.push(part)
  }
  return parts.join('/') || null
}

type Json = Record<string, unknown>
const object = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const string = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const strings = (v: unknown): string[] => list(v).filter((x): x is string => typeof x === 'string').slice(0, MAX)
const isLanguage = (v: unknown): v is string => typeof v === 'string' && /^[\w.+#-]{1,50}$/.test(v)
const isScope = (v: unknown): v is string => typeof v === 'string' && /^[\w.+-]{1,100}$/.test(v)
const builtIn = (id: string) => LANGUAGE_IDS.includes(id)
const unique = (of: string[]) => [...new Set(of)]
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function short(names: string[]): string {
  const all = unique(names)
  return (all.length > 10 ? [...all.slice(0, 10), '…'] : all).join(', ')
}

/** What of a package.json is used. Throws if it is no extension's. */
export function readManifest(json: unknown, nls?: unknown): Manifest {
  const { publisher, name, version, ...m } = object(json)
  const id = `${String(publisher)}.${String(name)}`
  if (!string(publisher) || !string(name) || !isExtensionId(id) || !isVersion(version)) throw new Error('Not an extension.')

  const words = object(nls)
  const text = (v: unknown, length: number): string => {
    const key = typeof v === 'string' ? /^%(.+)%$/.exec(v)?.[1] : undefined
    const word = key === undefined ? v : Object.hasOwn(words, key) ? (string(words[key]) ?? object(words[key])['message']) : key
    return (string(word) ?? '').slice(0, length)
  }
  const ignored: string[] = []
  const given = object(m['contributes'])
  /** The usable entries of one kind. */
  function read<T>(kind: string, use: (entry: Json) => T | null): T[] {
    const entries = list(given[kind])
    const used = entries.slice(0, MAX).map((e) => use(object(e))).filter((e) => e !== null)
    const bad = entries.length - used.length
    if (bad) ignored.push(`${count(bad, 'entry', 'entries')} of ${kind} that cannot be used`)
    return used
  }
  const file = (v: unknown): string | null => {
    const path = safePath(v as string)
    return path && DATA.test(path) ? path : null
  }
  const label = (entry: Json) => text(entry['label'], 100) || text(entry['id'], 100)

  const themes = read('themes', (e): Contributions['themes'][number] | null => {
    const path = file(e['path'])
    const uiTheme = (['vs', 'hc-black', 'hc-light'] as const).find((t) => t === e['uiTheme']) ?? 'vs-dark'
    return path && label(e) ? { label: label(e), uiTheme, path } : null
  })
  const iconThemes = read('iconThemes', (e): Contributions['iconThemes'][number] | null => {
    const path = file(e['path'])
    return path && string(e['id']) ? { id: text(e['id'], 100), label: label(e), path } : null
  })
  const snippets = read('snippets', (e): Contributions['snippets'][number] | null => {
    const path = file(e['path'])
    return path && isLanguage(e['language']) ? { language: ownLanguage(e['language']), path } : null
  })
  const named: string[] = []
  const rules: string[] = []
  const languages = read('languages', (e): Contributions['languages'][number] | null => {
    if (!isLanguage(e['id'])) return null
    const id = ownLanguage(e['id'])
    const ending = (x: string) => (/^\.[^/\\]{1,50}$/.test(x) ? x.slice(1).toLowerCase() : '')
    const extensions = unique(strings(e['extensions']).map(ending).filter(Boolean))
    const filenames = unique(strings(e['filenames']).filter((f) => /^[^/\\]{1,100}$/.test(f)).map((f) => f.toLowerCase()))
    const configuration = file(e['configuration'])
    if (!builtIn(id)) named.push(text(strings(e['aliases'])[0], 100) || id)
    else if (configuration) rules.push(`rules for ${id} (built in)`)
    return { id, extensions, filenames, ...(configuration && !builtIn(id) ? { configuration } : {}) }
  })
  ignored.push(...unique(rules))
  const grammars = read('grammars', (e): Contributions['grammars'][number] | null => {
    const path = file(e['path'])
    const { scopeName } = e
    if (!path || !isScope(scopeName) || (e['language'] !== undefined && !isLanguage(e['language']))) return null
    const injectTo = strings(e['injectTo']).filter(isScope)
    const language = isLanguage(e['language']) && !injectTo.length ? ownLanguage(e['language']) : undefined
    const embedded = Object.entries(object(e['embeddedLanguages'])).filter((x): x is [string, string] => isScope(x[0]) && isLanguage(x[1]))
    return {
      ...(language ? { language } : {}),
      scopeName,
      path,
      ...(injectTo.length ? { injectTo } : {}),
      ...(embedded.length ? { embeddedLanguages: Object.fromEntries(embedded.slice(0, MAX).map(([k, v]) => [k, ownLanguage(v)])) } : {})
    }
  })
  const taken = grammars.filter((g) => g.language && builtIn(g.language))
  ignored.push(...unique(taken.map((g) => `grammar for ${g.language} (built in)`)))
  const own = grammars.filter((g) => !taken.includes(g))

  const more = languages.filter((l) => builtIn(l.id) && l.extensions.length + l.filenames.length > 0).map((l) => l.id)
  const [forLanguage, inside] = [own.flatMap((g) => g.language ?? []), own.flatMap((g) => g.injectTo ?? [])]
  const shared = own.filter((g) => !g.language && !g.injectTo).length
  const loaded = [
    themes.length && `${count(themes.length, 'color theme', 'color themes')}: ${short(themes.map((t) => t.label))}`,
    iconThemes.length && `${count(iconThemes.length, 'icon theme', 'icon themes')}: ${short(iconThemes.map((t) => t.label))}`,
    snippets.length && `snippets for ${short(snippets.map((s) => s.language))}`,
    named.length && `languages: ${short(named)}`,
    more.length && `more file types for ${short(more)}`,
    forLanguage.length && `grammars for ${short(forLanguage)}`,
    inside.length && `grammars inside ${short(inside)}`,
    shared && `${count(shared, 'grammar', 'grammars')} that others use`
  ].filter((line) => typeof line === 'string')

  const used = ['themes', 'iconThemes', 'snippets', 'grammars', 'languages']
  ignored.push(...Object.keys(given).filter((k) => !used.includes(k)).slice(0, MAX).map((k) => k.slice(0, 100)))
  if (m['main'] || m['browser']) ignored.push('its program')
  if (list(m['extensionPack']).length + list(m['extensionDependencies']).length) ignored.push('other extensions it needs')
  const license = text(m['license'], 100)
  return {
    id,
    version,
    name: text(m['displayName'], 200) || String(name),
    description: text(m['description'], 1000),
    ...(license ? { license } : {}),
    uses: { themes, iconThemes, snippets, grammars: own, languages },
    loaded,
    ignored
  }
}
