// Paths and command lines for dev containers. No imports: the main process and the renderer both load this.

export interface Inside {
  cli: string
  /** The folder on Windows. */
  root: string
  /** The same folder inside, for example /workspaces/proj. */
  workspace: string
  name: string
}

/** Runs its arguments in the folder given as the first one; they are parameters, so nothing in them is ever read as shell. */
export const WRAP = 'cd "$0" && exec "$@"'

/** $0 is the workspace, the rest are program names: the repo's own tools first, then the container's PATH. */
export const FIND =
  'for n in "$@"; do for d in node_modules/.bin .venv/bin venv/bin; do [ -x "$0/$d/$n" ] && { echo "$0/$d/$n"; exit 0; }; done; p=$(command -v "$n") && { echo "$p"; exit 0; }; done; exit 127'

const slashed = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '')
const absolute = (p: string) => /^[a-z]:(\/|$)/i.test(p) || p.startsWith('//')
const dotted = (p: string) => p.split('/').includes('..')

/** What comes after the folder, or null when the path is not inside it. `rest` keeps the path's own spelling. */
function within(folder: string, path: string): string | null {
  if (path.length < folder.length || path.slice(0, folder.length).toLowerCase() !== folder.toLowerCase()) return null
  const rest = path.slice(folder.length)
  return rest === '' ? '' : rest.startsWith('/') ? rest : null
}

/** A Windows path as the container sees it. */
export function toInside(i: Pick<Inside, 'root' | 'workspace'>, hostPath: string): string | null {
  const path = slashed(hostPath)
  if (!absolute(path) || dotted(path)) return null
  const rest = within(slashed(i.root), path)
  return rest === null ? null : i.workspace.replace(/\/+$/, '') + rest
}

/** A path in the container as Windows spells it. */
export function toHostPath(i: Pick<Inside, 'root' | 'workspace'>, containerPath: string): string | null {
  if (!containerPath.startsWith('/') || dotted(containerPath)) return null
  const workspace = i.workspace.replace(/\/+$/, '')
  if (containerPath.slice(0, workspace.length) !== workspace) return null
  const rest = containerPath.slice(workspace.length)
  if (rest !== '' && !rest.startsWith('/')) return null
  return (slashed(i.root) + rest.replace(/\/+$/, '')).replaceAll('/', '\\')
}

/** `devcontainer exec` for one command: the folder, the program and its arguments each travel as an argument of their own. */
export function execCommand(
  i: Inside,
  program: string,
  args: string[],
  o: { cwd?: string; env?: Record<string, string | null> } = {}
): { file: string; args: string[] } {
  const env = Object.entries(o.env ?? {}).flatMap(([key, value]) => (value === null ? [] : ['--remote-env', `${key}=${value}`]))
  return { file: i.cli, args: ['exec', '--workspace-folder', i.root, ...env, '--', 'sh', '-c', WRAP, o.cwd ?? i.workspace, program, ...args] }
}

/** The CLI writes its log to stderr and, last, one JSON line to stdout. */
export function parseUp(stdout: string): { workspace: string } | { error: string } {
  const lines = stdout.split(/\r?\n/).filter((l) => l.trim().startsWith('{'))
  const last = lines[lines.length - 1]
  let result: { outcome?: unknown; remoteWorkspaceFolder?: unknown; message?: unknown; description?: unknown }
  try {
    result = JSON.parse(last ?? '')
  } catch {
    return { error: 'The dev container CLI gave no result.' }
  }
  if (result.outcome === 'success' && typeof result.remoteWorkspaceFolder === 'string' && result.remoteWorkspaceFolder.startsWith('/')) {
    return { workspace: result.remoteWorkspaceFolder }
  }
  const why = [result.message, result.description].find((t) => typeof t === 'string' && t)
  return { error: typeof why === 'string' ? why : 'The dev container could not be started.' }
}

const posix = (root: string) => root.startsWith('/')

/** A workspace path as a debug adapter writes it: in the style of the root it runs under. */
export function dapSource(root: string, path: string): string {
  return posix(root)
    ? [root.replace(/\/+$/, ''), ...(path ? [path] : [])].join('/')
    : [root.replace(/[\\/]+$/, ''), ...(path ? [path.replaceAll('/', '\\')] : [])].join('\\')
}

/** The workspace path of a debug adapter's source path, or null outside the folder. */
export function fromDapSource(root: string, p: string | undefined): string | null {
  if (typeof p !== 'string') return null
  if (posix(root)) {
    if (!p.startsWith('/') || dotted(p)) return null
    const folder = root.replace(/\/+$/, '')
    if (p.slice(0, folder.length) !== folder) return null
    const rest = p.slice(folder.length)
    return rest === '' ? '' : rest.startsWith('/') ? rest.slice(1) : null
  }
  const path = slashed(p)
  if (!absolute(path) || dotted(path)) return null
  const rest = within(slashed(root), path)
  return rest === null ? null : rest.slice(1)
}
