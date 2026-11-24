import { readFileSync, unwatchFile, watchFile } from 'node:fs'
import type { Settings } from '../shared/api'

export const DEFAULT_SETTINGS: Settings = {
  'editor.fontSize': 14,
  'editor.tabSize': 4,
  'editor.wordWrap': 'off',
  'terminal.shell': null,
  'git.blame.inline': true,
  'ai.ollama.url': 'http://localhost:11434',
  'editor.formatOnSave': false
}

const positive = (v: unknown) => typeof v === 'number' && v > 0
const valid: Record<keyof Settings, (v: unknown) => boolean> = {
  'editor.fontSize': positive,
  'editor.tabSize': positive,
  'editor.wordWrap': (v) => v === 'on' || v === 'off',
  'terminal.shell': (v) => v === null || typeof v === 'string',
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

export function watchSettings(file: string, cb: (s: Settings) => void): () => void {
  const listener = () => cb(loadSettings(file))
  watchFile(file, { interval: 500 }, listener)
  return () => unwatchFile(file, listener)
}
