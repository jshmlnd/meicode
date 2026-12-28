import type { DebuggerId } from '../../shared/api'
import { parseJsonc } from '../../shared/jsonc'

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** `config`: as in launch.json. The main process fills in ${workspaceFolder}. `before`: a task it wants first. */
export interface Launch { name: string; debugger: DebuggerId; config: Json; before?: string }

const TYPES: Record<string, DebuggerId> = { node: 'js', 'pwa-node': 'js', python: 'python', debugpy: 'python' }
const FILES: Record<string, DebuggerId> = { js: 'js', mjs: 'js', cjs: 'js', ts: 'js', mts: 'js', cts: 'js', py: 'python' }

export function launchFile(path: string): Launch | null {
  const type = /\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? ''
  const id = Object.hasOwn(FILES, type) ? FILES[type] : undefined
  return id ? { name: path.slice(path.lastIndexOf('/') + 1), debugger: id, config: { program: `\${workspaceFolder}/${path}` } } : null
}

/** What .vscode/launch.json offers, as far as meicode has a debugger for it. `file`: the open one. */
export function launchConfigs(text: string, file: string | undefined, os: 'windows' | 'linux' = 'windows'): Launch[] {
  const json = parseJsonc(text)
  const list = isObject(json) ? json['configurations'] : undefined
  if (!Array.isArray(list)) return []
  const name = file?.slice(file.lastIndexOf('/') + 1)
  const dir = file?.includes('/') ? `/${file.slice(0, file.lastIndexOf('/'))}` : ''
  const values: Record<string, string> = file && name
    ? { file: `\${workspaceFolder}/${file}`, relativeFile: file, fileBasename: name, fileBasenameNoExtension: name.replace(/\.[^.]+$/, ''), fileDirname: `\${workspaceFolder}${dir}` }
    : {}
  const fill = (v: unknown): unknown =>
    typeof v === 'string' ? v.replace(/\$\{(\w+)\}/g, (all, key: string) => (Object.hasOwn(values, key) ? values[key]! : all))
    : Array.isArray(v) ? v.map(fill)
    : isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]))
    : v
  return list.filter(isObject).flatMap((raw): Launch[] => {
    const all = isObject(raw[os]) ? { ...raw, ...raw[os] } : raw
    const type = typeof all['type'] === 'string' && Object.hasOwn(TYPES, all['type']) ? TYPES[all['type']] : undefined
    if (!type) return []
    const before = all['preLaunchTask']
    return [{
      name: typeof all['name'] === 'string' && all['name'] ? all['name'] : 'Unnamed',
      debugger: type,
      config: fill(all) as Json,
      ...(before !== undefined && { before: typeof before === 'string' ? before : 'a task' })
    }]
  })
}

interface Change { range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }; text: string }
/** Where these lines are after an edit. */
export function moveLines(lines: readonly number[], changes: readonly Change[], lineCount: number): number[] {
  let moved = [...lines]
  // From the bottom up, so the lines of the next change still count from before the edit.
  for (const { range: r, text } of [...changes].sort((a, b) => b.range.startLineNumber - a.range.startLineNumber || b.range.startColumn - a.range.startColumn)) {
    const added = text.split('\n').length - 1
    const shift = added - (r.endLineNumber - r.startLineNumber)
    // An edit at the very start of a line pushes that line itself.
    const first = r.startLineNumber === r.endLineNumber && r.startColumn === 1 && r.endColumn === 1 ? r.startLineNumber - 1 : r.startLineNumber
    moved = moved.map((line) => (line > r.endLineNumber || (line === r.endLineNumber && line > first) ? line + shift : line > r.startLineNumber ? Math.min(line, r.startLineNumber + added) : line))
  }
  return [...new Set(moved.map((line) => Math.min(Math.max(line, 1), lineCount)))].sort((a, b) => a - b)
}
