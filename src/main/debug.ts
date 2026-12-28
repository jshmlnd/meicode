import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { connect } from 'node:net'
import { isAbsolute, join, normalize } from 'node:path'
import type { Breakpoints, DebugEvent, DebuggerId, DebugStep, StackFrame, Variable } from '../shared/api'
import { dapSource, fromDapSource, type Inside } from '../shared/container'
import { Dap, isObject, type Json } from './dap'
import { adapterInside, debuggers, installDebugger, startAdapter } from './debuggers'
import { handle, rootOf } from './ipc'
import { canonicalRel, resolveInWorkspace } from './paths'
import { killTree } from './spawn'
import { send, type WindowContext } from './windows'

const START_MS = 20_000
const MAX_VARIABLES = 1000
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : [])
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' ? v : 0)

const within = <T>(ms: number, what: string, promise: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(what)), ms)))
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

/** One program that is being debugged. js-debug opens a session of its own for each process in it. */
export class Debugging {
  private readonly sessions = new Map<number, Dap>()
  private nextId = 1
  private ended = false
  private port = 0
  private errors = ''
  /** Rejects when the debugger is gone, so that nothing waits for it. */
  private readonly gone: Promise<never>
  private fail!: (e: Error) => void

  constructor(
    private readonly root: string,
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly id: DebuggerId,
    private readonly breakpoints: Breakpoints,
    private readonly report: (e: DebugEvent) => void,
    /** The debugger and its program are in here, and name files as they are called there. */
    private readonly inside?: Inside
  ) {
    this.gone = new Promise((_, reject) => (this.fail = reject))
    this.gone.catch(() => {})
    child.stderr.on('data', (chunk: Buffer) => (this.errors = (this.errors + chunk.toString()).slice(-2000)))
    child.on('error', (e) => this.finish(e.message.includes('ENOENT') ? 'Python was not found. Install it, or put it on the PATH.' : e.message))
    child.on('exit', () => this.finish())
  }

  private emit(e: DebugEvent): void {
    if (!this.ended) this.report(e)
  }

  async start(config: Json): Promise<void> {
    if (this.id === 'js') this.port = await within(START_MS, 'The debugger did not start.', Promise.race([this.listening(), this.gone]))
    await within(START_MS, 'The program did not start.', Promise.race([this.open(config), this.gone]))
  }

  private listening(): Promise<number> {
    return new Promise((resolve) => {
      let said = ''
      this.child.stdout.on('data', (chunk: Buffer) => {
        said += chunk.toString()
        const port = /listening at .*:(\d+)\s/i.exec(said)?.[1]
        if (port) resolve(Number(port))
      })
    })
  }

  private async open(config: Json, isRoot = true): Promise<void> {
    const id = this.nextId++
    let ready!: () => void
    const initialized = new Promise<void>((resolve) => (ready = resolve))
    const socket = this.id === 'js' ? connect(this.port, '127.0.0.1') : null
    const dap: Dap = new Dap(socket ?? this.child.stdout, socket ?? this.child.stdin, {
      onEvent: (name, body) => {
        if (name === 'initialized') ready()
        else if (name === 'terminated' && isRoot) this.finish()
        else this.onEvent(id, name, body)
      },
      onRequest: (command, args) => {
        if (command !== 'startDebugging' || !isObject(args['configuration'])) throw new Error('Meicode cannot do this.')
        const child = { ...args['configuration'], request: args['request'] }
        this.open(child, false).catch((e: Error) => this.emit({ type: 'output', text: `${e.message}\n`, error: true }))
      },
      onClose: () => {
        this.sessions.delete(id)
        socket?.destroy()
        if (isRoot) this.finish()
        else this.emit({ type: 'continued', session: id })
      }
    })
    this.sessions.set(id, dap)
    const can = await dap.request('initialize', {
      clientID: 'meicode', clientName: 'Meicode', adapterID: text(config['type']), pathFormat: 'path', linesStartAt1: true, columnsStartAt1: true,
      supportsStartDebuggingRequest: true, supportsRunInTerminalRequest: false, supportsVariableType: true
    })
    const started = dap.request(config['request'] === 'attach' ? 'attach' : 'launch', config)
    // It may fail before the debugger is ready for breakpoints.
    await Promise.race([initialized, started.then(() => initialized)])
    await Promise.all(Object.entries(this.breakpoints).map(([path, lines]) => this.tell(dap, path, lines)))
    const filters = list(can['exceptionBreakpointFilters'])
    if (filters.length) await dap.request('setExceptionBreakpoints', { filters: filters.filter((f) => f['default']).map((f) => f['filter']) })
    if (can['supportsConfigurationDoneRequest']) await dap.request('configurationDone')
    await started
  }

  private onEvent(session: number, name: string, body: Json): void {
    if (name === 'stopped') {
      this.emit({ type: 'stopped', session, thread: num(body['threadId']), reason: text(body['reason']), text: text(body['text']) || text(body['description']) })
    } else if (name === 'continued') this.emit({ type: 'continued', session })
    else if (name === 'output' && body['category'] !== 'telemetry') {
      this.emit({ type: 'output', text: text(body['output']), error: body['category'] === 'stderr' || body['category'] === 'important' })
    }
  }

  private async tell(dap: Dap, path: string, lines: number[]): Promise<void> {
    const file = resolveInWorkspace(this.root, path)
    await dap.request('setBreakpoints', { source: { path: this.inside ? dapSource(this.inside.workspace, path) : file, name: path.slice(path.lastIndexOf('/') + 1) }, breakpoints: lines.map((line) => ({ line })), lines })
  }

  async setBreakpoints(path: string, lines: number[]): Promise<void> {
    this.breakpoints[path] = lines
    await Promise.all([...this.sessions.values()].map((dap) => this.tell(dap, path, lines)))
  }

  private session(id: number): Dap {
    const dap = this.sessions.get(id)
    if (!dap) throw new Error('The program has ended.')
    return dap
  }

  async step(step: DebugStep, session?: number, thread?: number): Promise<void> {
    if (step !== 'pause') return void (await this.session(session!).request(step, { threadId: thread }))
    for (const dap of this.sessions.values()) {
      const threadId = list((await dap.request('threads'))['threads'])[0]?.['id']
      if (threadId !== undefined) await dap.request('pause', { threadId })
    }
  }

  async stack(session: number, thread: number): Promise<StackFrame[]> {
    const { stackFrames } = await this.session(session).request('stackTrace', { threadId: thread, startFrame: 0, levels: 100 })
    return list(stackFrames).map((f) => {
      const source = isObject(f['source']) ? f['source'] : {}
      return {
        id: num(f['id']), name: text(f['name']), path: this.inFolder(text(source['path'])), source: text(source['name']) || text(source['path']),
        line: num(f['line']), column: num(f['column']) || 1, label: f['presentationHint'] === 'label'
      }
    })
  }

  private inFolder(path: string): string | null {
    if (this.inside) {
      const rel = fromDapSource(this.inside.workspace, path)
      return rel && existsSync(join(this.root, rel)) ? rel : null
    }
    if (!isAbsolute(path) || !existsSync(path)) return null
    const rel = canonicalRel(this.root, path)
    return rel.startsWith('..') || isAbsolute(rel) ? null : rel
  }

  async scopes(session: number, frameId: number): Promise<Variable[]> {
    const { scopes } = await this.session(session).request('scopes', { frameId })
    return list(scopes).map((s) => ({ name: text(s['name']), value: '', ref: num(s['variablesReference']) }))
  }

  async variables(session: number, ref: number): Promise<Variable[]> {
    const { variables } = await this.session(session).request('variables', { variablesReference: ref })
    const all = list(variables)
    const shown = all.slice(0, MAX_VARIABLES).map((v) => ({ name: text(v['name']), value: text(v['value']), ref: num(v['variablesReference']) }))
    return all.length > MAX_VARIABLES ? [...shown, { name: '…', value: `${all.length - MAX_VARIABLES} more`, ref: 0 }] : shown
  }

  async evaluate(session: number, expression: string, frameId?: number): Promise<Variable> {
    const r = await this.session(session).request('evaluate', { expression, context: 'repl', ...(frameId !== undefined && { frameId }) })
    return { name: expression, value: text(r['result']), ref: num(r['variablesReference']) }
  }

  /** A program that meicode started ends; one it only joined goes on. */
  async stop(terminateDebuggee: boolean): Promise<void> {
    // The inner ones first: js-debug's outer session does not answer while one of them is left.
    for (const dap of [...this.sessions.values()].reverse()) {
      if (!this.ended) await within(1000, '', Promise.race([dap.request('disconnect', { terminateDebuggee }), this.gone])).catch(() => {})
    }
    this.finish()
  }

  finish(problem = ''): void {
    if (this.ended) return
    this.ended = true
    const lines = this.errors.trim().split(/\r?\n/)
    // Node ends with its version, after the error.
    this.fail(new Error(problem || lines.findLast((l) => /^\w*Error\b/.test(l)) || lines.at(-1) || 'The debugger has stopped.'))
    if (this.child.pid !== undefined && this.child.exitCode === null) killTree(this.child)
    this.sessions.clear()
    this.report({ type: 'ended' })
  }
}

const VENVS = ['.venv/Scripts/python.exe', 'venv/Scripts/python.exe']

const fill = (v: unknown, root: string): unknown =>
  typeof v === 'string' ? v.replace(/\$\{workspace(Folder|Root)\}/g, () => root)
  : Array.isArray(v) ? v.map((x) => fill(x, root))
  : isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, root)]))
  : v

/** What the debugger is told. The console is meicode's, so the program cannot ask for input. */
export function complete(id: DebuggerId, root: string, raw: Json): Json {
  const config = fill(raw, root) as Json
  // A container's root is no Windows path.
  if (!root.startsWith('/')) for (const key of ['program', 'cwd']) if (isAbsolute(text(config[key]))) config[key] = normalize(text(config[key]))
  const all = { cwd: root, ...config, request: config['request'] === 'attach' ? 'attach' : 'launch', console: 'internalConsole' }
  // shortcut: programs that a Python program starts are not debugged; add their sessions if someone needs it
  if (id === 'python') return { justMyCode: true, ...all, type: 'python', subProcess: false, redirectOutput: true }
  const env = isObject(config['env']) ? config['env'] : {}
  return { skipFiles: ['<node_internals>/**'], ...all, type: 'pwa-node', outputCapture: 'std', __workspaceFolder: root, env: { ELECTRON_RUN_AS_NODE: null, ...env } }
}

export const pythonOf = (root: string, config: Json): string | null => {
  const named = text(config['python']) || text(config['pythonPath'])
  return named || (VENVS.map((p) => join(root, p)).find((p) => existsSync(p)) ?? null)
}

interface Run { debugging: Debugging; launched: boolean }
const runs = new Map<WindowContext, Run>()
/** What a window is looking up in its container before it can start there. */
const lookups = new Map<WindowContext, object>()

async function stop(ctx: WindowContext): Promise<void> {
  if (lookups.delete(ctx)) send(ctx, 'debug:event', { type: 'ended' })
  const run = runs.get(ctx)
  await run?.debugging.stop(run.launched)
}

/** The debugger inside, unless the user stops, or the window goes, while it is looked up. */
async function lookedUp(ctx: WindowContext, inside: Inside, id: DebuggerId, config: Json): Promise<ChildProcessWithoutNullStreams> {
  const mine = {}
  const onWindowGone = () => void lookups.delete(ctx)
  lookups.set(ctx, mine)
  ctx.disposers.push(onWindowGone)
  try {
    return await adapterInside(inside, id, text(config['python']) || text(config['pythonPath']) || null, () => lookups.get(ctx) === mine)
  } finally {
    if (lookups.get(ctx) === mine) lookups.delete(ctx)
    ctx.disposers = ctx.disposers.filter((d) => d !== onWindowGone)
  }
}

async function start(ctx: WindowContext, id: DebuggerId, config: Json, breakpoints: Breakpoints): Promise<void> {
  const opened = rootOf(ctx)
  // Debuggers do not find a file again by its short name, such as ADMINI~1.
  const root = /~\d/.test(opened) ? realpathSync.native(opened) : opened
  await stop(ctx)
  const inside = ctx.container
  const python = id === 'python' && !inside ? pythonOf(root, fill(config, root) as Json) : null
  const child = inside ? await lookedUp(ctx, inside, id, fill(config, inside.workspace) as Json) : startAdapter(id, python)
  const onWindowGone = () => debugging.finish()
  const debugging: Debugging = new Debugging(root, child, id, { ...breakpoints }, (e) => {
    if (e.type === 'ended') {
      ctx.disposers = ctx.disposers.filter((d) => d !== onWindowGone)
      if (runs.get(ctx)?.debugging === debugging) runs.delete(ctx)
    }
    send(ctx, 'debug:event', e)
  }, inside)
  const all = complete(id, inside?.workspace ?? root, python ? { ...config, python } : config)
  runs.set(ctx, { debugging, launched: all['request'] === 'launch' })
  ctx.disposers.push(onWindowGone)
  try {
    await debugging.start(all)
  } catch (e) {
    debugging.finish()
    throw e
  }
}

export function registerDebugIpc(): void {
  const current = (ctx: WindowContext): Debugging => {
    const run = runs.get(ctx)
    if (!run) throw new Error('Nothing is being debugged.')
    return run.debugging
  }
  handle('debug:list', () => debuggers())
  handle('debug:install', (_ctx, id: string) => installDebugger(id))
  handle('debug:start', (ctx, id: DebuggerId, config: Json, breakpoints: Breakpoints) => start(ctx, id, config, breakpoints))
  handle('debug:stop', (ctx) => stop(ctx))
  handle('debug:setBreakpoints', (ctx, path: string, lines: number[]) => runs.get(ctx)?.debugging.setBreakpoints(path, lines))
  handle('debug:step', (ctx, step: DebugStep, session?: number, thread?: number) => {
    if (!['continue', 'next', 'stepIn', 'stepOut', 'pause'].includes(step)) throw new Error('unknown step')
    return current(ctx).step(step, session, thread)
  })
  handle('debug:stack', (ctx, session: number, thread: number) => current(ctx).stack(session, thread))
  handle('debug:scopes', (ctx, session: number, frame: number) => current(ctx).scopes(session, frame))
  handle('debug:variables', (ctx, session: number, ref: number) => current(ctx).variables(session, ref))
  handle('debug:evaluate', (ctx, session: number, expression: string, frame?: number) => current(ctx).evaluate(session, expression, frame))
}
