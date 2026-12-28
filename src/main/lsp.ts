import type { ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { ipcMain } from 'electron'
import { SERVERS, type ServerId, type ServerInfo } from '../shared/servers'
import type { Inside } from '../shared/container'
import { findInside } from './container'
import { handle, rootOf } from './ipc'
import { repoOf, store } from './notes'
import { log } from './output'
import { execProgram, killTree, spawnServer } from './spawn'
import { allWindows, contextFor, send, type WindowContext } from './windows'

const MAX_HEADER = 64 * 1024
const MAX_BODY = 256 * 1024 * 1024
const END = Buffer.from('\r\n\r\n')

export const frame = (message: unknown): Buffer => {
  const body = Buffer.from(JSON.stringify(message))
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body])
}

/** Cuts a server's output into its messages. */
export class Framer {
  private chunks: Buffer[] = []
  private size = 0
  /** How much is needed before looking again: putting the pieces of a large message together each time would be quadratic. */
  private needed = 0

  push(chunk: Buffer): unknown[] {
    this.chunks.push(chunk)
    this.size += chunk.length
    const messages: unknown[] = []
    while (this.size > 0 && this.size >= this.needed) {
      const all = this.chunks.length === 1 ? this.chunks[0]! : Buffer.concat(this.chunks)
      this.chunks = [all]
      const end = all.indexOf(END)
      if (end < 0) {
        if (all.length > MAX_HEADER) throw new Error('Not a language server.')
        break
      }
      const length = Number(/^content-length: *(\d+) *$/im.exec(all.subarray(0, end).toString('latin1'))?.[1] ?? NaN)
      if (!(length <= MAX_BODY)) throw new Error('Not a language server.')
      const start = end + END.length
      this.needed = start + length
      if (all.length < this.needed) break
      try {
        messages.push(JSON.parse(all.subarray(start, this.needed).toString()))
      } catch {
        throw new Error('Not a language server.')
      }
      this.chunks = [all.subarray(this.needed)]
      this.size = this.chunks[0]!.length
      this.needed = 0
    }
    return messages
  }
}

/** Tells every message of a server that was just started. One that says something else is ended. */
export function readMessages(child: ChildProcess, name: string, message: (m: unknown) => void, log: (text: string) => void): void {
  const framer = new Framer()
  child.stdout!.on('data', (chunk: Buffer) => {
    try {
      for (const m of framer.push(chunk)) message(m)
    } catch (e) {
      child.stdout!.removeAllListeners('data')
      log(`${name}: ${(e as Error).message}`)
      killTree(child)
    }
  })
  child.stderr!.on('data', (chunk: Buffer) => log(`${name}: ${chunk.toString().trimEnd()}`))
  // It may be gone when something is sent; its exit tells.
  child.stdin!.on('error', () => {})
}

const builtIns = () => join(dirname(createRequire(import.meta.url).resolve('vscode-langservers-extracted/package.json')), 'lib')

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false

/** A repo's own programs come first, then the computer's. */
export function findProgram(root: string | null, names: string[], path: string): string | null {
  const own = root === null ? [] : ['node_modules/.bin', '.venv/Scripts', 'venv/Scripts'].map((d) => join(root, d))
  const dirs = [...own, ...path.split(delimiter).filter((d) => isAbsolute(d))]
  for (const name of names) {
    for (const dir of dirs) {
      const found = ['.exe', '.cmd'].map((ext) => join(dir, name + ext)).find(isFile)
      if (found) return found
    }
  }
  return null
}

const major = (version: string | undefined) => Number(/(\d+)\./.exec(version ?? '')?.[1] ?? 0)

/** Older ones have no server. */
async function findTypeScript(root: string, names: string[], path: string, inside?: Inside): Promise<string | null> {
  if (inside) {
    const there = await findInside(inside, names)
    return there && major((await execProgram(there, ['--version'], root, { inside })).stdout) >= 7 ? there : null
  }
  let own = 0
  try {
    own = major((JSON.parse(readFileSync(join(root, 'node_modules/typescript/package.json'), 'utf8')) as { version?: string }).version)
  } catch {
    // The repo has none.
  }
  const local = own >= 7 ? findProgram(root, names, '') : null
  if (local) return local
  const found = findProgram(null, names, path)
  return found && major((await execProgram(found, ['--version'], root)).stdout) >= 7 ? found : null
}

interface Hooks {
  message(id: ServerId, message: unknown): void
  exit(id: ServerId, code: number | null): void
  log(text: string): void
}

/** The servers of one window. */
export class ServerHost {
  private children = new Map<ServerId, Promise<ChildProcess | 'missing'>>()

  constructor(
    private root: string,
    private path: string,
    private hooks: Hooks,
    private inside?: Inside
  ) {}

  async start(id: ServerId): Promise<'running' | 'missing' | 'unneeded'> {
    const info = SERVERS.find((s) => s.id === id)
    if (!info) throw new Error('Unknown server.')
    if (info.needs && !existsSync(join(this.root, info.needs))) return 'unneeded'
    let child = this.children.get(id)
    if (!child) {
      child = this.launch(info)
      this.children.set(id, child)
    }
    if ((await child) !== 'missing') return 'running'
    // It may be installed by the next try.
    this.children.delete(id)
    return 'missing'
  }

  private async launch(info: ServerInfo): Promise<ChildProcess | 'missing'> {
    const found = this.inside
      ? info.id === 'typescript'
        ? await findTypeScript(this.root, info.commands, this.path, this.inside)
        : await findInside(this.inside, info.commands)
      : await (info.id === 'typescript' ? findTypeScript : findProgram)(this.root, info.commands, this.path)
    // What comes with Meicode is on this computer, not in a container.
    const program = found ?? (info.builtIn && !this.inside ? join(builtIns(), info.builtIn) : null)
    if (!program) return 'missing'
    this.hooks.log(`> ${program} ${info.args.join(' ')}`)
    const child = spawnServer(program, info.args, this.root, this.inside)
    readMessages(child, info.name, (m) => this.isCurrent(info.id, child) && this.hooks.message(info.id, m), this.hooks.log)
    const ended = (code: number | null) => {
      if (!this.isCurrent(info.id, child)) return
      this.children.delete(info.id)
      this.hooks.exit(info.id, code)
    }
    child.on('error', (e) => {
      this.hooks.log(`${info.name}: ${e.message}`)
      ended(null)
    })
    child.on('exit', ended)
    this.running.set(info.id, child)
    return child
  }

  private running = new Map<ServerId, ChildProcess>()
  private isCurrent = (id: ServerId, child: ChildProcess) => this.running.get(id) === child

  send(id: ServerId, message: unknown): void {
    this.running.get(id)?.stdin!.write(frame(message))
  }

  async stop(id: ServerId): Promise<void> {
    const pending = this.children.get(id)
    this.children.delete(id)
    const child = await pending
    if (!child || child === 'missing') return
    if (this.isCurrent(id, child)) this.running.delete(id)
    killTree(child)
  }

  dispose(): void {
    for (const id of [...this.children.keys()]) void this.stop(id)
  }
}

const realRoot = (ctx: WindowContext) => realpathSync.native(rootOf(ctx))

const hosts = new WeakMap<WindowContext, ServerHost>()

function hostOf(ctx: WindowContext): ServerHost {
  let host = hosts.get(ctx)
  if (!host) {
    const made = new ServerHost(realRoot(ctx), process.env['PATH'] ?? '', {
      message: (id, m) => send(ctx, 'lsp:message', id, m),
      exit: (id, code) => send(ctx, 'lsp:exit', id, code),
      log: (text) => log(ctx, 'Languages', text)
    }, ctx.container)
    host = made
    hosts.set(ctx, made)
    // A reload may also bring another folder.
    ctx.disposers.push(() => {
      made.dispose()
      hosts.delete(ctx)
    })
  }
  return host
}

/** Language tools run code of the folder, so the owner decides once per repo. Without a database nothing is trusted. */
export async function isTrusted(ctx: WindowContext): Promise<boolean | null> {
  return repoOf(ctx).then((id) => (id === null ? null : store().trusted(id)), () => null)
}

export function registerLspIpc(): void {
  // Servers in a container speak its paths, so the window's addresses are built from the workspace there.
  handle('lsp:root', (ctx) => ctx.container?.workspace ?? realRoot(ctx))
  handle('lsp:trusted', isTrusted)
  handle('lsp:trust', async (ctx, on: boolean) => {
    rootOf(ctx)
    const id = (await repoOf(ctx))!
    store().setTrusted(id, on)
    for (const w of allWindows()) {
      if ((await repoOf(w).catch(() => null)) !== id) continue
      if (!on) hosts.get(w)?.dispose()
      send(w, 'lsp:trust', on)
    }
  })
  handle('lsp:start', async (ctx, id: ServerId) => ((await isTrusted(ctx)) ? hostOf(ctx).start(id) : 'untrusted'))
  handle('lsp:stop', (ctx, id: ServerId) => hosts.get(ctx)?.stop(id))
  ipcMain.on('lsp:send', (e, id: ServerId, message: unknown) => hosts.get(contextFor(e.sender))?.send(id, message))
}
