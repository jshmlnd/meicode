import { parseJsonc } from '../../shared/jsonc'

export interface Task { label: string; command: string; cwd?: string; build?: 'default' | 'yes' }
type Shell = 'powershell' | 'posix' | 'cmd'

/** What the terminal runs: nothing chosen means PowerShell. */
export function shellKind(setting: string | null | undefined): Shell {
  const name = (setting ?? '').split(/[\\/]/).pop()!.toLowerCase().replace(/\.exe$/, '')
  if (name === 'cmd') return 'cmd'
  return /^((ba|z|da|k)?sh|fish)$/.test(name) ? 'posix' : 'powershell'
}

/** One word for the shell, whatever is in it. */
export function quote(shell: Shell, text: string): string {
  if (/^[\w./:\\-]+$/.test(text) && (shell !== 'posix' || !text.includes('\\'))) return text
  // PowerShell also ends a string at the curly quotes.
  if (shell === 'powershell') return `'${text.replace(/['‘’‚‛]/g, '$&$&')}'`
  return shell === 'posix' ? `'${text.replaceAll("'", "'\\''")}'` : `"${text}"`
}

export const inFolder = (shell: Shell, cwd: string, command: string): string =>
  `${shell === 'cmd' ? 'cd /d' : 'cd'} ${quote(shell, cwd)}${shell === 'posix' ? ' && ' : shell === 'cmd' ? ' & ' : '; '}${command}`

const RUNNERS: Record<string, string> = {
  js: 'node', mjs: 'node', cjs: 'node', ts: 'node', mts: 'node', cts: 'node', jsx: 'npx tsx', tsx: 'npx tsx',
  py: 'python', rb: 'ruby', php: 'php', go: 'go run', lua: 'lua', r: 'Rscript', jl: 'julia', dart: 'dart run',
  java: 'java', swift: 'swift', sh: 'bash', ps1: 'powershell -File'
}
/** The command that runs a file, or null if meicode knows none. */
export function runnerFor(shell: Shell, path: string): string | null {
  const type = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''
  // The shell itself runs these.
  if (/^(bat|cmd)$/.test(type) || (type === 'ps1' && shell === 'powershell')) {
    if (shell === 'cmd') return `".\\${path.replaceAll('/', '\\')}"`
    return (shell === 'powershell' ? '& ' : '') + quote(shell, `./${path}`)
  }
  // With ./ a file named like an option is still a file.
  return RUNNERS[type] ? `${RUNNERS[type]} ${quote(shell, `./${path}`)}` : null
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function packageTasks(text: string, runner: string, shell: Shell): Task[] {
  const json = parseJsonc(text)
  const scripts = isObject(json) ? json['scripts'] : undefined
  if (!isObject(scripts)) return []
  return Object.keys(scripts).map((name) => ({ label: `${runner} run ${name}`, command: `${runner} run ${quote(shell, name)}`, ...(name === 'build' && { build: 'yes' as const }) }))
}

/** `values` fill in ${workspaceFolder}, ${file} and the like. A task meicode cannot run is left out. */
export function vscodeTasks(text: string, shell: Shell, values: Record<string, string>, os: 'windows' | 'linux' = 'windows'): Task[] {
  const json = parseJsonc(text)
  const list = isObject(json) ? json['tasks'] : undefined
  if (!Array.isArray(list)) return []
  // shortcut: no dependsOn, env, inputs or problemMatcher; add them when a real tasks.json needs one
  return list.filter(isObject).flatMap((raw): Task[] => {
    const task = isObject(raw[os]) ? { ...raw, ...raw[os] } : raw
    const fill = (s: string) => s.replace(/\$\{(\w+)\}/g, (all, name: string) => values[name] ?? all)
    const args = (Array.isArray(task['args']) ? task['args'] : []).map((a) => (isObject(a) ? a['value'] : a)).filter((a) => typeof a === 'string')
    const command =
      typeof task['command'] === 'string' ? [fill(task['command']), ...args.map((a) => quote(shell, fill(a)))].join(' ')
      : task['type'] === 'npm' && typeof task['script'] === 'string' ? `npm run ${quote(shell, task['script'])}`
      : null
    if (!command) return []
    const group = task['group']
    const build = group === 'build' ? 'yes' : isObject(group) && group['kind'] === 'build' ? (group['isDefault'] ? 'default' : 'yes') : undefined
    const cwd = isObject(task['options']) && typeof task['options']['cwd'] === 'string' ? fill(task['options']['cwd']) : undefined
    return [{ label: typeof task['label'] === 'string' ? task['label'] : command, command, ...(cwd && { cwd }), ...(build && { build }) }]
  })
}

/** The one Run Build Task starts, or undefined if the user has to pick. */
export function buildTask(tasks: Task[]): Task | undefined {
  const builds = tasks.filter((t) => t.build)
  return builds.find((t) => t.build === 'default') ?? (builds.length === 1 ? builds[0] : undefined)
}
