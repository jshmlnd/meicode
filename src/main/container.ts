import type { ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, delimiter, isAbsolute, join } from 'node:path'
import { execCommand, FIND, type Inside, parseUp } from '../shared/container'
import { parseJsonc } from '../shared/jsonc'
import { handle } from './ipc'
import { isTrusted } from './lsp'
import { log } from './output'
import { execHost, type ExecResult, killTree, viaNode } from './spawn'
import { reloadIn, type WindowContext } from './windows'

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

const runNode = (script: string, args: string[], cwd: string, onStart?: (c: ChildProcess) => void): Promise<ExecResult> => {
  const n = viaNode(script, args)
  return execHost(n.file, n.args, { cwd, env: n.env, onStart })
}

/** A program in the container: the repo's own first, then the container's PATH. Null when there is none. */
export async function findInside(inside: Inside, names: string[], ms = 30_000): Promise<string | null> {
  const run = execCommand(inside, 'sh', ['-c', FIND, inside.workspace, ...names])
  let timer: NodeJS.Timeout | undefined
  let late = false
  const { code, stdout, stderr } = await runNode(run.file, run.args, inside.root, (c) => {
    timer = setTimeout(() => ((late = true), killTree(c)), ms)
  }).finally(() => clearTimeout(timer))
  if (late) throw new Error('The dev container did not answer in time.')
  const found = stdout.split(/\r?\n/)[0]?.trim()
  if (code === 0 && found) return found
  // 127 is the lookup's own "not found"; any other failure is the CLI or the container.
  if (code === 127) return null
  throw new Error(stderr.trim().split(/\r?\n/).slice(-3).join('\n') || 'The dev container could not be reached.')
}

export type Runner = (file: string, args: string[], cwd: string, onStderr: (text: string) => void, onChild?: (child: ChildProcess) => void) => Promise<{ code: number; stdout: string }>

/** The CLI writes its progress to stderr and its answer to stdout. */
const run: Runner = async (file, args, cwd, onStderr, onChild) => {
  let timer: NodeJS.Timeout | undefined
  let late = false
  const result = runNode(file, args, cwd, (c) => {
    c.stderr?.on('data', (d: Buffer) => onStderr(d.toString()))
    onChild?.(c)
    timer = setTimeout(() => ((late = true), killTree(c)), LONG)
  })
  const { code, stdout } = await result.finally(() => clearTimeout(timer))
  if (late) throw new Error('It took too long.')
  return { code, stdout }
}

/** Starts the folder's container, or rejects with something fit to show. */
export async function up(cli: string, root: string, onLog: (line: string) => void, runner: Runner = run, onChild?: (child: ChildProcess) => void): Promise<Inside> {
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
  }, onChild)
  if (partial) line(partial)
  const said = tail.join('\n')
  // The Docker engine's own words, not any text that has "connect" in it.
  if (code !== 0 && /Cannot connect to the Docker daemon|error during connect|docker_engine|Is the docker daemon running/i.test(said + stdout)) {
    throw new Error('Docker does not seem to be running. Start Docker Desktop and try again.')
  }
  if (code !== 0) throw new Error(reason(stdout, said))
  const result = parseUp(stdout)
  if ('error' in result) throw new Error(result.error)
  return { cli, root, workspace: result.workspace, name: configFor(root)?.name ?? basename(root) }
}

/** The CLI's own reason first: what it logged last may have nothing to do with it. */
const reason = (stdout: string, said: string): string => {
  const parsed = parseUp(stdout)
  return [stdout.includes('"error"') && 'error' in parsed ? parsed.error : '', said].filter(Boolean).join('\n') || 'The dev container could not be started.'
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
    const root = ctx.root
    const inside = await up(cli, root, (text) => log(ctx, 'Dev Container', text), d.run, (child) => ctx.disposers.push(() => killTree(child)))
    // The window may have gone, or moved to another folder, while it built.
    if (ctx.win.isDestroyed() || ctx.root !== root) throw new Error('The window changed while the container was starting.')
    reloadIn(ctx, inside)
  } finally {
    starting.delete(ctx)
  }
}

export function registerContainerIpc(): void {
  handle('container:state', (ctx) => ({
    config: ctx.container || !ctx.root ? null : (configFor(ctx.root)?.name ?? null),
    inside: ctx.container?.name ?? null,
    busy: starting.has(ctx)
  }))
  // Its initializeCommand runs on this computer, so the folder has to be trusted, like for its language tools.
  handle('container:reopen', async (ctx) => {
    if (ctx.root && configFor(ctx.root) && !(await isTrusted(ctx))) return 'untrusted' as const
    return reopenIn(ctx, { path: process.env['PATH'] ?? '' })
  })
  handle('container:local', (ctx) => reloadIn(ctx, undefined))
}
