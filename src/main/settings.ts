import { existsSync, readFileSync, unwatchFile, watchFile, writeFileSync } from 'node:fs'
import type { Settings, Snippet } from '../shared/api'

export const DEFAULT_SETTINGS: Settings = {
  'editor.fontSize': 14,
  'editor.tabSize': 4,
  'editor.wordWrap': 'off',
  'terminal.shell': null,
  'git.blame.inline': true,
  'ai.ollama.url': 'http://localhost:11434',
  'files.autoSave': false,
  'layout.density': 'comfortable',
  'updates.checkAtStart': true,
  'editor.colorTheme': null,
  'explorer.iconTheme': null,
  keybindings: {},
  snippets: {},
  'editor.formatOnSave': false,
  'github.clientId': null,
  'liveshare.server': null,
  'liveshare.name': null
}

const positive = (v: unknown) => typeof v === 'number' && v > 0
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isSnippet = (v: unknown): v is Snippet =>
  isObject(v) && typeof v['prefix'] === 'string' && typeof v['body'] === 'string' && ['string', 'undefined'].includes(typeof v['language'])
const valid: Record<keyof Settings, (v: unknown) => boolean> = {
  'editor.fontSize': positive,
  'editor.tabSize': positive,
  'editor.wordWrap': (v) => v === 'on' || v === 'off',
  'terminal.shell': (v) => v === null || typeof v === 'string',
  'github.clientId': (v) => v === null || typeof v === 'string',
  'liveshare.server': (v) => v === null || typeof v === 'string',
  'liveshare.name': (v) => v === null || typeof v === 'string',
  'git.blame.inline': (v) => typeof v === 'boolean',
  'ai.ollama.url': (v) => typeof v === 'string' && /^https?:\/\/[^/]/.test(v) && URL.canParse(v),
  'files.autoSave': (v) => typeof v === 'boolean',
  'layout.density': (v) => v === 'comfortable' || v === 'compact',
  'updates.checkAtStart': (v) => typeof v === 'boolean',
  'editor.colorTheme': (v) => v === null || typeof v === 'string',
  'explorer.iconTheme': (v) => v === null || typeof v === 'string',
  keybindings: (v) => isObject(v) && Object.values(v).every((k) => k === null || typeof k === 'string'),
  snippets: (v) => isObject(v) && Object.values(v).every(isSnippet),
  'editor.formatOnSave': (v) => typeof v === 'boolean'
}

export function loadSettings(file: string): Settings {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
  const given = Object.entries((raw ?? {}) as object).filter(([k, v]) => valid[k as keyof Settings]?.(v))
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(given) }
}

/** Changes one setting and leaves the rest of the file as it is. */
export function setSetting(file: string, key: string, value: unknown): void {
  if (!Object.hasOwn(valid, key) || !valid[key as keyof Settings](value)) throw new Error(`${key} cannot be set to that`)
  let raw: unknown = {}
  if (existsSync(file)) {
    try {
      raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '') || '{}')
    } catch {
      raw = null
    }
  }
  // Writing now would throw away what the user typed there.
  if (!isObject(raw)) throw new Error('settings.json has a mistake in it. Correct it first.')
  writeFileSync(file, JSON.stringify({ ...raw, [key]: value }, null, 2) + '\n')
}

export function watchSettings(file: string, cb: (s: Settings) => void): () => void {
  const listener = () => cb(loadSettings(file))
  watchFile(file, { interval: 500 }, listener)
  return () => unwatchFile(file, listener)
}
