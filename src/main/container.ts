import { existsSync, readFileSync } from 'node:fs'
import { basename, delimiter, isAbsolute, join } from 'node:path'
import { execCommand, FIND, type Inside, parseUp } from '../shared/container'
import { parseJsonc } from '../shared/jsonc'
import { handle } from './ipc'
import { log } from './output'
import { execHost, type ExecResult, killTree, viaNode } from './spawn'
import type { WindowContext } from './windows'

const LONG = 30 * 60_000
const INSTALL = 'Install the Dev Containers CLI: npm install -g @devcontainers/cli'

/** The config of the folder, as the CLI looks for it. The name is the config's own, else the folder's. */
export function configFor(root: string): { name: string } | null {
  const file = ['.devcontainer/devcontainer.json', '.devcontainer.json'].map((f) => join(root, f)).find((f) => existsSync(f))
  if (!file) return null
  let name: unknown
  try {
    name = (parseJsonc(readFileSync(file, 'utf8')) as { name?: unknown } | null)?.name
  } catch {
    // A file that does not parse is still the folder's config; the CLI will say what is wrong with it.
  }
  return { name: typeof name === 'string' && name ? name : basename(root) }
}

/** The CLI's own script, found beside the devcontainer.cmd that npm put on the path. It is run by node, not through that .cmd, whose quoting would break the quotes in our arguments. */
export const findCli = (path: string): string | null =>
  path
    .split(delimiter)
    .filter((dir) => isAbsolute(dir) && existsSync(join(dir, 'devcontainer.cmd')))
    .map((dir) => join(dir, 'node_modules', '@devcontainers', 'cli', 'devcontainer.js'))
    .find((script) => existsSync(script)) ?? null

const runNode = (script: string, args: string[], cwd: string, onStart?: (c: import('node:child_process').ChildProcess) => void): Promise<ExecResult> => {
  const n = viaNode(script, args)
  return execHost(n.file, n.args, { cwd, env: n.env, onStart })
}

/** A program in the container: the repo's own first, then the container's PATH. Null when there is none. */
export async function findInside(inside: Inside, names: string[]): Promise<string | null> {
  const run = execCommand(inside, 'sh', ['-c', FIND, inside.workspace, ...names])
  const { code, stdout } = await runNode(run.file, run.args, inside.root)
  const found = stdout.split(/\r?\n/)[0]?.trim()
  return code === 0 && found ? found : null
}

export type Runner = (file: string, args: string[], cwd: string, onStderr: (text: string) => void) => Promise<{ code: number; stdout: string }>

/** The CLI writes its progress to stderr and its answer to stdout. */
const run: Runner = async (file, args, cwd, onStderr) => {
  let timer: NodeJS.Timeout | undefined
  let late = false
  const result = runNode(file, args, cwd, (c) => {
    c.stderr?.on('data', (d: Buffer) => onStderr(d.toString()))
    timer = setTimeout(() => ((late = true), killTree(c)), LONG)
  })
  const { code, stdout } = await result.finally(() => clearTimeout(timer))
  if (late) throw new Error('It took too long.')
  return { code, stdout }
}

/** Starts the folder's container, or rejects with something fit to show. */
export async function up(cli: string, root: string, onLog: (line: string) => void, runner: Runner = run): Promise<Inside> {
  const tail: string[] = []
  let partial = ''
  const line = (text: string) => {
    tail.push(text)
    if (tail.length > 20) tail.shift()
    onLog(text)
  }
  const { code, stdout } = await runner(cli, ['up', '--workspace-folder', root], root, (text) => {
    const lines = (partial + text).split(/\r?\n/)
    partial = lines.pop()!
    lines.filter(Boolean).forEach(line)
  })
  if (partial) line(partial)
  const said = tail.join('\n')
  if (/docker/i.test(said + stdout) && /daemon|pipe|connect|not running/i.test(said + stdout) && code !== 0) {
    throw new Error('Docker does not seem to be running. Start Docker Desktop and try again.')
  }
  if (code !== 0) throw new Error(parseErrorOr(stdout, said))
  const result = parseUp(stdout)
  if ('error' in result) throw new Error(result.error)
  return { cli, root, workspace: result.workspace, name: configFor(root)?.name ?? basename(root) }
}

const parseErrorOr = (stdout: string, said: string): string => {
  const parsed = parseUp(stdout)
  return said || ('error' in parsed ? parsed.error : 'The dev container could not be started.')
}

const starting = new WeakSet<WindowContext>()

/** Starts the window's container, then reloads the window to run inside it. */
export async function reopenIn(ctx: WindowContext, d: { path: string; run?: Runner }): Promise<void> {
  if (starting.has(ctx)) throw new Error('Already starting.')
  if (!ctx.root) throw new Error('Open a folder first.')
  if (!configFor(ctx.root)) throw new Error('This folder has no devcontainer.json.')
  const cli = findCli(d.path)
  if (!cli) throw new Error(INSTALL)
  starting.add(ctx)
  try {
    ctx.container = await up(cli, ctx.root, (text) => log(ctx, 'Dev Container', text), d.run)
  } finally {
    starting.delete(ctx)
  }
  ctx.win.webContents.reload()
}

export function registerContainerIpc(): void {
  handle('container:state', (ctx) => ({
    config: ctx.container || !ctx.root ? null : (configFor(ctx.root)?.name ?? null),
    inside: ctx.container?.name ?? null,
    busy: starting.has(ctx)
  }))
  handle('container:reopen', (ctx) => reopenIn(ctx, { path: process.env['PATH'] ?? '' }))
  handle('container:local', (ctx) => {
    ctx.container = undefined
    ctx.win.webContents.reload()
  })
}
