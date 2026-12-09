import { realpathSync } from 'node:fs'
import { mkdir, stat, unlink } from 'node:fs/promises'
import { dirname, sep } from 'node:path'
import { ipcMain } from 'electron'
import type { FileContent, Version } from '../shared/api'
import { HIDDEN } from '../shared/workflow'
import { type Checkpoint, Checkpoints } from './checkpoints'
import * as files from './fs'
import { noteVersion } from './history'
import { gitOf, handle, rootOf } from './ipc'
import { repoOf, store } from './notes'
import { agentPath, canonicalRel, toRel } from './paths'
import { runShell } from './spawn'
import { contextFor, type WindowContext } from './windows'

const MAX_COMMAND = 4000

export function replaceOnce(text: string, find: string, replace: string): string {
  if (!find) throw new Error('Nothing to find.')
  const at = text.indexOf(find)
  if (at < 0) throw new Error('Not found.')
  if (text.indexOf(find, at + 1) >= 0) throw new Error('Found more than once.')
  return text.slice(0, at) + replace + text.slice(at + find.length)
}

/** Why the owner could not judge this command by reading it. */
export function commandProblem(command: string): string | null {
  if (!command.trim()) return 'The command is empty.'
  if (command.length > MAX_COMMAND) return `The command is longer than ${MAX_COMMAND} characters.`
  return command.replace(/\r?\n|\t/g, '').search(HIDDEN) >= 0 ? 'The command has hidden characters.' : null
}

/** What the agent writes there would run without a yes. */
export function requireOpen(abs: string, closed: string[]): void {
  const path = abs.toLowerCase()
  if (closed.some((c) => path === c.toLowerCase() || path.startsWith(c.toLowerCase() + sep))) {
    throw new Error(`${abs} is off limits: git runs commands from it.`)
  }
}

export function cut(output: string, max = 30_000): string {
  if (output.length <= max) return output
  const half = max / 2
  return `${output.slice(0, half)}\n[${output.length - max} characters left out]\n${output.slice(-half)}`
}

async function existing(root: string, rel: string): Promise<{ abs: string; content: FileContent | null }> {
  const abs = agentPath(root, rel)
  const found = await stat(abs).catch(() => null)
  if (found?.isDirectory()) throw new Error(`${rel} is a folder.`)
  return { abs, content: found && (await files.readFile(abs)) }
}

async function save(root: string, checkpoint: Checkpoint, abs: string, text: string, old: FileContent | null): Promise<string> {
  await checkpoint.touch(abs)
  const { eol, bom, stamp } = old?.kind === 'text' ? old : { eol: '\n' as const, bom: false, stamp: undefined }
  await mkdir(dirname(abs), { recursive: true })
  if ('conflict' in (await files.writeFile(abs, text, eol, bom, stamp))) throw new Error('The file changed meanwhile. Read it again.')
  return canonicalRel(root, abs)
}

// These return the path as the disk spells it.
export async function writeFile(root: string, checkpoint: Checkpoint, rel: string, text: string): Promise<string> {
  const { abs, content } = await existing(root, rel)
  if (content && content.kind !== 'text') throw new Error(`${rel} is not a text file.`)
  return save(root, checkpoint, abs, text, content)
}

export async function editFile(root: string, checkpoint: Checkpoint, rel: string, find: string, replace: string): Promise<string> {
  const { abs, content } = await existing(root, rel)
  if (!content) throw new Error(`${rel} does not exist.`)
  if (content.kind !== 'text') throw new Error(`${rel} is not a text file.`)
  const lf = (text: string) => text.replaceAll('\r\n', '\n')
  return save(root, checkpoint, abs, replaceOnce(content.text, lf(find), lf(replace)), content)
}

export async function removeFile(root: string, checkpoint: Checkpoint, rel: string): Promise<string> {
  const abs = agentPath(root, rel)
  const found = await stat(abs).catch(() => null)
  if (!found) throw new Error(`${rel} does not exist.`)
  if (found.isDirectory()) throw new Error(`${rel} is a folder.`)
  await checkpoint.touch(abs)
  const name = canonicalRel(root, abs)
  await unlink(abs)
  return name
}

const commands = new Map<WindowContext, AbortController>()

/** Runs a command the owner said yes to, in the panel or by the allow-list. */
async function run(ctx: WindowContext, command: string, ms: number) {
  const problem = commandProblem(command)
  if (problem) throw new Error(problem)
  if (commands.has(ctx)) throw new Error('A command is already running.')
  const controller = new AbortController()
  const stop = () => controller.abort()
  commands.set(ctx, controller)
  ctx.disposers.push(stop)
  const timer = setTimeout(stop, Math.min(Math.max(Number(ms) || 0, 1000), 600_000))
  try {
    const { code, output } = await runShell(rootOf(ctx), command, controller.signal, ctx.container)
    return { code, output: cut(output) }
  } finally {
    clearTimeout(timer)
    commands.delete(ctx)
    ctx.disposers = ctx.disposers.filter((d) => d !== stop)
  }
}

const repo = async (ctx: WindowContext) => (await repoOf(ctx))!

export function registerAgentIpc(): void {
  /** With the file as it was before, and after. */
  const kept = async <T>(ctx: WindowContext, path: string, source: Version['source'], run: () => Promise<T>): Promise<T> => {
    const abs = agentPath(rootOf(ctx), path)
    await noteVersion(ctx, abs, 'before')
    const result = await run()
    await noteVersion(ctx, abs, source)
    return result
  }
  const checkpoints = (ctx: WindowContext) => new Checkpoints(rootOf(ctx), gitOf(ctx))
  const at = (ctx: WindowContext, id: string) => checkpoints(ctx).get(id)

  handle('agent:begin', async (ctx) => (await checkpoints(ctx).begin()).id)
  handle('agent:checkpoints', (ctx) => checkpoints(ctx).list())
  handle('agent:changes', async (ctx, id: string) => (await at(ctx, id)).changes())
  handle('agent:original', async (ctx, id: string, path: string) => {
    const bytes = await (await at(ctx, id)).original(path)
    return bytes && files.decode(bytes, '')
  })
  handle('agent:revert', async (ctx, id: string, path: string) => {
    await kept(ctx, path, 'restore', async () => (await at(ctx, id)).revert(path))
  })
  handle('agent:restore', async (ctx, id: string) => (await at(ctx, id)).restore())

  handle('agent:read', async (ctx, path: string) => {
    const { content } = await existing(rootOf(ctx), path)
    if (!content) throw new Error(`${path} does not exist.`)
    return content
  })
  handle('agent:resolve', (ctx, path: string) => toRel(realpathSync.native(rootOf(ctx)), agentPath(rootOf(ctx), path)))
  /** The checkpoint to change `path` under. */
  const changing = async (ctx: WindowContext, id: string, path: string) => {
    requireOpen(agentPath(rootOf(ctx), path), await gitOf(ctx).closed())
    return at(ctx, id)
  }
  handle('agent:write', async (ctx, id: string, path: string, text: string) => {
    const checkpoint = await changing(ctx, id, path)
    return kept(ctx, path, 'agent', () => writeFile(rootOf(ctx), checkpoint, path, text))
  })
  handle('agent:edit', async (ctx, id: string, path: string, find: string, replace: string) => {
    const checkpoint = await changing(ctx, id, path)
    return kept(ctx, path, 'agent', () => editFile(rootOf(ctx), checkpoint, path, find, replace))
  })
  handle('agent:remove', async (ctx, id: string, path: string) => {
    const checkpoint = await changing(ctx, id, path)
    return kept(ctx, path, 'agent', () => removeFile(rootOf(ctx), checkpoint, path))
  })

  handle('agent:command', async (ctx, command: string) => {
    const problem = commandProblem(command)
    if (problem) throw new Error(problem)
    // Without a database nothing is allowed, and the owner is asked.
    const allowed = await repo(ctx).then((id) => store().isAllowed(id, command)).catch(() => false)
    return allowed ? 'allowed' : 'ask'
  })
  handle('agent:allow', async (ctx, command: string) => store().allow(await repo(ctx), command))
  handle('agent:allowed', async (ctx) => store().allowed(await repo(ctx)))
  handle('agent:forget', async (ctx, command: string) => store().forget(await repo(ctx), command))
  handle('agent:run', run)
  ipcMain.on('agent:stop', (e) => commands.get(contextFor(e.sender))?.abort())
}
