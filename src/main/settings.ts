import { readFileSync, unwatchFile, watchFile, writeFileSync } from 'node:fs'
import type { Settings } from '../shared/api'

export const DEFAULT_SETTINGS: Settings = {
  'editor.fontSize': 14,
  'editor.tabSize': 4,
  'editor.wordWrap': 'off',
  'terminal.shell': null,
  'git.blame.inline': true,
  'ai.ollama.url': 'http://localhost:11434',
  'editor.formatOnSave': false,
  'workbench.colorTheme': null,
  'workbench.iconTheme': null,
  'github.clientId': null,
  'debug.jsDebugPath': null,
  'liveshare.server': null,
  'liveshare.name': null
}

const positive = (v: unknown) => typeof v === 'number' && v > 0
const textOrNull = (v: unknown) => v === null || typeof v === 'string'
const valid: Record<keyof Settings, (v: unknown) => boolean> = {
  'editor.fontSize': positive,
  'editor.tabSize': positive,
  'editor.wordWrap': (v) => v === 'on' || v === 'off',
  'terminal.shell': textOrNull,
  'workbench.colorTheme': textOrNull,
  'workbench.iconTheme': textOrNull,
  'github.clientId': textOrNull,
  'debug.jsDebugPath': textOrNull,
  'liveshare.server': textOrNull,
  'liveshare.name': textOrNull,
  'git.blame.inline': (v) => typeof v === 'boolean',
  'editor.formatOnSave': (v) => typeof v === 'boolean',
  'ai.ollama.url': (v) => typeof v === 'string' && /^https?:\/\/[^/]/.test(v) && URL.canParse(v)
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

/** Changes one setting and keeps the others. */
export function setSetting(file: string, key: keyof Settings, value: unknown): void {
  if (!Object.hasOwn(valid, key) || !valid[key](value)) throw new Error(`${key} cannot be ${JSON.stringify(value)}.`)
  let raw: unknown = {}
  try {
    raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') raw = null
  }
  // Writing over a mistake would lose the settings.
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('settings.json has a mistake. Correct it first.')
  writeFileSync(file, JSON.stringify({ ...raw, [key]: value }, null, 2) + '\n')
}

export function watchSettings(file: string, cb: (s: Settings) => void): () => void {
  const listener = () => cb(loadSettings(file))
  watchFile(file, { interval: 500 }, listener)
  return () => unwatchFile(file, listener)
}
