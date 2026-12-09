import { parseJsonc } from './jsonc'

export type Adapter = 'js' | 'python'
export interface Launch {
  name: string
  adapter: Adapter
  request: 'launch' | 'attach'
  config: Record<string, unknown>
  preLaunchTask?: string
}

const ADAPTERS: Record<string, Adapter> = { node: 'js', 'pwa-node': 'js', debugpy: 'python', python: 'python' }
const MAX = 200

export function readLaunch(text: string): { launches: Launch[]; problems: string[] } {
  let json: unknown
  try {
    json = parseJsonc(text)
  } catch (e) {
    return { launches: [], problems: [`launch.json cannot be read. ${(e as Error).message}`] }
  }
  const list = (json as { configurations?: unknown } | null)?.configurations
  const launches: Launch[] = []
  const problems: string[] = []
  for (const entry of Array.isArray(list) ? list.slice(0, MAX) : []) {
    const config = (entry ?? {}) as Record<string, unknown>
    const { name, type, request, preLaunchTask } = config
    if (typeof name !== 'string' || typeof type !== 'string') {
      problems.push('A configuration without a name or a type was left out.')
    } else if (!Object.hasOwn(ADAPTERS, type)) {
      problems.push(`"${name}": the type ${type} is not supported.`)
    } else if (request !== 'launch' && request !== 'attach') {
      problems.push(`"${name}": "request" must be launch or attach.`)
    } else {
      launches.push({ name, adapter: ADAPTERS[type]!, request, config, ...(typeof preLaunchTask === 'string' ? { preLaunchTask } : {}) })
    }
  }
  return { launches, problems }
}

/** What F5 does in a folder without a launch.json. */
export function defaultLaunch(path: string): Launch | null {
  const ending = /\.([cm]?[jt]s|py)$/i.exec(path)?.[1]?.toLowerCase()
  if (!ending) return null
  const type = ending === 'py' ? 'debugpy' : 'node'
  const name = `Debug ${path.slice(path.lastIndexOf('/') + 1)}`
  return { name, adapter: ADAPTERS[type]!, request: 'launch', config: { name, type, request: 'launch', program: '${file}' } }
}

/** `file` is relative to `root`, with forward slashes. */
export interface Vars {
  root: string
  file: string | null
  env: Record<string, string>
  home: string
}

function value(name: string, { root, file, env, home }: Vars): string {
  if (name.startsWith('env:')) return env[name.slice(4)] ?? ''
  if (name === 'workspaceFolder' || name === 'workspaceRoot' || name === 'cwd') return root
  const sep = root.startsWith('/') ? '/' : '\\'
  if (name === 'workspaceFolderBasename') return root.slice(root.lastIndexOf(sep) + 1)
  if (name === 'userHome') return home
  if (name === 'pathSeparator' || name === '/') return sep
  if (!/^(file|relativeFile|relativeFileDirname|fileBasename|fileBasenameNoExtension|fileDirname|fileExtname)$/.test(name)) {
    throw new Error(`meicode cannot replace \${${name}} in launch.json.`)
  }
  if (file === null) throw new Error('Open the file to debug first.')
  const relative = sep === '/' ? file : file.replaceAll('/', '\\')
  const absolute = `${root}${sep}${relative}`
  const base = relative.slice(relative.lastIndexOf(sep) + 1)
  const dot = base.lastIndexOf('.')
  const ending = dot > 0 ? base.slice(dot) : ''
  return {
    file: absolute,
    relativeFile: relative,
    relativeFileDirname: relative.slice(0, relative.length - base.length - 1) || '.',
    fileBasename: base,
    fileBasenameNoExtension: base.slice(0, base.length - ending.length),
    fileDirname: absolute.slice(0, absolute.length - base.length - 1),
    fileExtname: ending
  }[name]!
}

function replace(v: unknown, vars: Vars): unknown {
  if (typeof v === 'string') return v.replace(/\$\{([^{}]*)\}/g, (_, name: string) => value(name, vars))
  if (Array.isArray(v)) return v.map((item) => replace(item, vars))
  if (!v || typeof v !== 'object') return v
  return Object.fromEntries(Object.entries(v).filter(([k]) => k !== '__proto__').map(([k, item]) => [k, replace(item, vars)]))
}

/** The arguments of `launch` or `attach`. Throws with the reason. */
export function resolveLaunch({ adapter, config }: Launch, vars: Vars): Record<string, unknown> {
  // debugServer would connect to whatever listens there.
  const { debugServer: _, preLaunchTask: __, postDebugTask: ___, ...rest } = config
  const defaults: Record<string, unknown> =
    adapter === 'js'
      ? { type: 'pwa-node', cwd: vars.root, console: 'internalConsole', outputCapture: 'std', __workspaceFolder: vars.root }
      : { type: 'debugpy', cwd: vars.root, console: 'integratedTerminal', justMyCode: true }
  const given = replace(rest, vars) as Record<string, unknown>
  return { ...defaults, ...given, type: defaults['type'] }
}
