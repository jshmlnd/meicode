import type { ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { createConnection, type Socket } from 'node:net'
import { isAbsolute } from 'node:path'
import { ipcMain } from 'electron'
import type { Inside } from '../shared/container'
import { type Adapter, type Launch, resolveLaunch } from '../shared/launch'
import { findInside } from './container'
import { handle, rootOf } from './ipc'
import { findProgram, frame, Framer, isTrusted } from './lsp'
import { openTerminal } from './pty'
import { execProgram, killTree, spawnPty, spawnServer } from './spawn'
import { contextFor, send, type WindowContext } from './windows'

const GET_JS = 'Download js-debug-dap-v*.tar.gz from github.com/microsoft/vscode-js-debug/releases, unpack it, and set "debug.jsDebugPath" to its src/dapDebugServer.js.'
const ENDED = 'The debug adapter ended.'
const UNREADABLE = 'The debug adapter sent something unreadable.'

export interface StartOptions {
  adapter: Adapter
  root: string
  /** Where programs are looked for. */
  path: string
  jsDebugPath: string | null
  python?: string
  /** The window's dev container: the adapter runs in it. */
  inside?: Inside
}
export interface Hooks {
  message(session: number, message: unknown): void
  /** The adapter ended by itself. */
  end(why: string): void
  log(text: string): void
}

let nextSession = 1

export class AdapterRun {
  private sessions = new Map<number, { write(bytes: Buffer): void; close(): void }>()
  private stopped = false

  constructor(
    private child: ChildProcess,
    private pipe: string | null,
    private hooks: Hooks
  ) {
    child.on('exit', () => this.fail(ENDED))
    child.on('error', (e) => this.fail(e.message))
    child.stdin!.on('error', () => {})
    child.stderr!.on('data', (chunk: Buffer) => hooks.log(chunk.toString().trimEnd()))
  }

  get pid(): number {
    return this.child.pid!
  }

  /** The session over the adapter's own input and output. */
  stdio(): number {
    const id = nextSession++
    this.read(this.child.stdout!, id)
    this.sessions.set(id, { write: (bytes) => void this.child.stdin!.write(bytes), close: () => {} })
    return id
  }

  async connect(): Promise<number> {
    if (this.pipe === null) throw new Error('This adapter has one session.')
    const socket: Socket = createConnection(this.pipe)
    await new Promise<void>((resolve, reject) => socket.once('connect', resolve).once('error', reject))
    const id = nextSession++
    socket.on('error', () => {})
    socket.on('close', () => this.sessions.delete(id))
    this.read(socket, id)
    this.sessions.set(id, { write: (bytes) => void socket.write(bytes), close: () => socket.destroy() })
    return id
  }

  private read(from: NodeJS.ReadableStream, id: number): void {
    const framer = new Framer()
    from.on('data', (chunk: Buffer) => {
      if (this.stopped) return
      try {
        for (const message of framer.push(chunk)) this.hooks.message(id, message)
      } catch {
        this.fail(UNREADABLE)
      }
    })
  }

  has(session: number): boolean {
    return this.sessions.has(session)
  }

  send(session: number, message: unknown): void {
    this.sessions.get(session)?.write(frame(message))
  }

  private fail(why: string): void {
    if (this.stopped) return
    this.stop()
    this.hooks.end(why)
  }

  stop(): void {
    if (this.stopped) return
    this.stopped = true
    for (const session of this.sessions.values()) session.close()
    this.sessions.clear()
    // Its pid may be another program's once it is gone.
    if (this.child.exitCode === null && this.child.signalCode === null) killTree(this.child)
  }
}

/** Resolves with the first session ready; `missing` says what the owner has to install. */
export async function startAdapter(o: StartOptions, hooks: Hooks, ms = 15_000): Promise<{ run: AdapterRun; session: number } | { missing: string }> {
  const { inside } = o
  if (o.adapter === 'python' && inside) {
    const python = o.python?.startsWith('/') ? o.python : await findInside(inside, [o.python ?? 'python3', 'python'])
    if (!python) return { missing: 'Install Python in the container.' }
    if ((await execProgram(python, ['-c', 'import debugpy'], o.root, { inside })).code !== 0) return { missing: `Run: ${python} -m pip install debugpy` }
    const run = new AdapterRun(spawnServer(python, ['-m', 'debugpy.adapter'], o.root, inside), null, hooks)
    return { run, session: run.stdio() }
  }
  if (inside) return { missing: 'JavaScript debugging is not available in a Dev Container yet.' }
  if (o.adapter === 'python') {
    const given = o.python && isAbsolute(o.python) ? o.python : null
    const python = given ?? findProgram(o.python ? null : o.root, [o.python ?? 'python'], o.path)
    if (!python) return { missing: 'Install Python.' }
    if ((await execProgram(python, ['-c', 'import debugpy'], o.root)).code !== 0) return { missing: `Run: ${python} -m pip install debugpy` }
    const run = new AdapterRun(spawnServer(python, ['-m', 'debugpy.adapter'], o.root), null, hooks)
    return { run, session: run.stdio() }
  }
  if (!o.jsDebugPath || !statSync(o.jsDebugPath, { throwIfNoEntry: false })?.isFile()) return { missing: GET_JS }
  // Never the repo's own node.
  const node = findProgram(null, ['node'], o.path)
  if (!node) return { missing: 'Install Node.js.' }
  // A pipe with a random name: the server asks for no password, and a network port is anybody's.
  const pipe = `\\\\.\\pipe\\meicode-dap-${randomBytes(16).toString('hex')}`
  const child = spawnServer(node, [o.jsDebugPath, pipe], o.root)
  const run = new AdapterRun(child, pipe, { ...hooks, end: (why) => failed(why) })
  let failed = (why: string): void => hooks.end(why)
  // Why it failed: the window has no run yet to show the adapter's errors under.
  let errors = ''
  child.stderr!.on('data', (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-1000)))
  await new Promise<void>((resolve, reject) => {
    const refuse = (why: string) => reject(new Error([why, errors.trim()].filter(Boolean).join('\n')))
    const timer = setTimeout(() => refuse('The debug adapter did not start in time.'), ms)
    let said = ''
    const settle = () => {
      clearTimeout(timer)
      failed = hooks.end
    }
    failed = (why) => {
      settle()
      // What it wrote last can arrive after it ended.
      setTimeout(() => refuse(why), 50)
    }
    child.stdout!.on('data', (chunk: Buffer) => {
      said = (said + chunk.toString()).slice(-1000)
      if (!said.includes('Debug server listening at')) return
      settle()
      resolve()
    })
  }).catch((e: Error) => {
    run.stop()
    throw e
  })
  return { run, session: await run.connect() }
}

/** For the reverse request runInTerminal: a name without a folder is looked up on the path, never in the folder. */
export function terminalCommand(args: string[], path: string): { shell: string; args: string[] } {
  if (!Array.isArray(args) || args.length === 0 || !args.every((a) => typeof a === 'string')) throw new Error('There is nothing to run.')
  const [first, ...rest] = args as [string, ...string[]]
  const shell = isAbsolute(first) ? first : (findProgram(null, [first.replace(/\.(exe|cmd)$/i, '')], path) ?? first)
  return { shell, args: rest }
}

/** One run in a window. */
const runs = new Map<WindowContext, { id: number; run: AdapterRun }>()
/** The newest start of a window whose adapter is not up yet. */
const starting = new Map<WindowContext, number>()
let nextRun = 1

/** `why`: told to the window, when it did not ask for this itself. */
export function stopDebugging(ctx: WindowContext, why?: string): void {
  const found = runs.get(ctx)
  found?.run.stop()
  runs.delete(ctx)
  starting.delete(ctx)
  if (found && why) send(ctx, 'debug:end', found.id, why)
}

function own(ctx: WindowContext, id: number): AdapterRun {
  const found = runs.get(ctx)
  if (found?.id !== id) throw new Error('That debug run has ended.')
  return found.run
}

export function registerDebugIpc(jsDebugPath: () => string | null): void {
  handle('debug:resolve', (ctx, launch: Launch, file: string | null) =>
    resolveLaunch(launch, { root: ctx.container?.workspace ?? realpathSync.native(rootOf(ctx)), file, env: process.env as Record<string, string>, home: homedir() })
  )
  handle('debug:start', async (ctx, adapter: Adapter, python?: string) => {
    const root = rootOf(ctx)
    if (!(await isTrusted(ctx))) return 'untrusted'
    stopDebugging(ctx)
    const id = nextRun++
    starting.set(ctx, id)
    // Before the wait: the window may close while the adapter starts.
    ctx.disposers.push(() => stopDebugging(ctx))
    const options = { adapter, root, path: process.env['PATH'] ?? '', jsDebugPath: jsDebugPath(), python, inside: ctx.container }
    const result = await startAdapter(options, {
      message: (session, m) => send(ctx, 'debug:message', session, m),
      end: (why) => {
        if (runs.get(ctx)?.id === id) runs.delete(ctx)
        send(ctx, 'debug:end', id, why)
      },
      log: (text) => send(ctx, 'debug:log', id, text)
    })
    if ('missing' in result) return result
    if (starting.get(ctx) !== id) {
      result.run.stop()
      throw new Error('The debugger was stopped.')
    }
    starting.delete(ctx)
    runs.set(ctx, { id, run: result.run })
    return { run: id, session: result.session }
  })
  handle('debug:connect', (ctx, id: number) => own(ctx, id).connect())
  handle('debug:stop', (ctx, id: number) => {
    if (runs.get(ctx)?.id === id) stopDebugging(ctx)
  })
  ipcMain.on('debug:send', (e, session: number, message: unknown) => {
    const found = runs.get(contextFor(e.sender))
    if (found?.run.has(session)) found.run.send(session, message)
  })
  handle('debug:terminal', (ctx, id: number, args: string[], cwd: string, env: Record<string, string | null>) => {
    own(ctx, id)
    // In a container the program is the container's: its first argument is looked up there, not here.
    const command = ctx.container ? { shell: String(args[0]), args: args.slice(1) } : terminalCommand(args, process.env['PATH'] ?? '')
    const pty = spawnPty(ctx, { ...command, cwd: typeof cwd === 'string' && cwd ? cwd : rootOf(ctx), env, cols: 120, rows: 30 })
    const terminal = openTerminal(ctx, pty)
    pty.onData(terminal.print)
    // Its tab stays, so that the output can be read.
    pty.onExit(({ exitCode }) => terminal.print(`\r\n[ended with code ${exitCode}]\r\n`))
    return terminal.id
  })
}
