import { dapSource, fromDapSource } from '../../shared/container'
import type { Launch } from '../../shared/launch'
import { errorText } from '../errors'
import { type Breakpoint, breakpointsFor, change, useBreakpoints } from './breakpoints'
import { Dap } from './protocol'
import { type Filter, type Frame, type Line, useDebug, type Variable } from './state'

const MAX_LINES = 5000
const MAX_VALUE = 10_000
const FRAMES = 50
const PAGE = 100
const UNTRUSTED = 'This folder is not trusted, so nothing in it can be run.'

interface Session {
  id: number
  name: string
  dap: Dap
  configured: boolean
  filters: Filter[]
  threads: { id: number; name: string; stopped: boolean }[]
  /** The adapter's breakpoint ids. */
  breakpoints: Map<number, Breakpoint>
}

interface Run {
  id: number | null
  root: string
  attached: boolean
  sessions: Map<number, Session>
}

let run: Run | null = null
/** Also those of a run that is ending: its answers still come. */
const connections = new Map<number, Dap>()
let last: { launch: Launch; file: string | null } | null = null
/** Goes up when what is shown is no longer true, so that late answers are dropped. */
let epoch = 0

const { setState: set, getState: get } = useDebug
const api = () => window.meicode.debug

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g
let pending: Line[] = []
function print(kind: Line['kind'], text: string, ref?: number): void {
  if (pending.length === 0) {
    setTimeout(() => {
      const lines = pending
      pending = []
      set((s) => ({ console: [...s.console, ...lines].slice(-MAX_LINES) }))
    })
  }
  pending.push({ kind, text: text.replace(ANSI, '').slice(0, MAX_VALUE), ...(ref ? { ref } : {}) })
  if (pending.length > MAX_LINES * 2) pending = pending.slice(-MAX_LINES)
}

export const clearConsole = (): void => set({ console: [] })

const publish = () =>
  set({ sessions: run ? [...run.sessions.values()].map(({ id, name, threads }) => ({ id, name, threads: [...threads] })) : [] })

const nothingShown = () => ({
  focus: null, frames: [], scopes: [], at: null, watches: get().watches.map((w) => ({ ...w, value: '', ref: 0, error: false }))
})

/** The path inside the folder, or null. A container's root is posix, a Windows one is not. */
function inside(root: string, given: string | undefined): string | null {
  if (root.startsWith('/')) return fromDapSource(root, given) || null
  const path = given?.replaceAll('/', '\\')
  if (!path ||!path.toLowerCase().startsWith(`${root.toLowerCase()}\\`)) return null
  return path.slice(root.length + 1).replaceAll('\\', '/')
}

const filtersOn = (filters: Filter[]) => {
  const chosen = useBreakpoints.getState().exceptions
  return filters.filter((f) => chosen[f.filter] ?? f.default).map((f) => f.filter)
}

async function setBreakpoints(session: Session, path: string): Promise<void> {
  const all = breakpointsFor(path).filter((b) => b.enabled)
  const source = { path: dapSource(run!.root, path), name: path.slice(path.lastIndexOf('/') + 1) }
  const breakpoints = all.map(({ line, condition, hitCondition, logMessage }) => ({ line, condition, hitCondition, logMessage }))
  const answer = await session.dap.request('setBreakpoints', { source, breakpoints: JSON.parse(JSON.stringify(breakpoints)) as unknown })
  all.forEach((b, i) => {
    const told = answer.breakpoints?.[i]
    if (!told) return
    if (typeof told.id === 'number') session.breakpoints.set(told.id, b)
    // js-debug confirms them later; an unconfirmed one must not undo a confirmed one of another session.
    if (!told.verified && b.verified) return
    change(b, { verified: !!told.verified, message: told.message, line: told.verified && told.line ? told.line : b.line })
  })
}

/** Tells every session about a file whose breakpoints changed. */
export function sendBreakpoints(path: string): void {
  for (const session of run?.sessions.values() ?? []) {
    if (session.configured) setBreakpoints(session, path).catch(() => {})
  }
}

const signature = (path: string) =>
  JSON.stringify(breakpointsFor(path).map(({ line, enabled, condition, hitCondition, logMessage }) => [line, enabled, condition, hitCondition, logMessage]))

useBreakpoints.subscribe((now, before) => {
  if (!run) return
  const paths = new Set([...now.list, ...before.list].map((b) => b.path))
  const old = (path: string) =>
    JSON.stringify(before.list.filter((b) => b.path === path).map(({ line, enabled, condition, hitCondition, logMessage }) => [line, enabled, condition, hitCondition, logMessage]))
  // A line the adapter moved itself is not sent back.
  for (const path of paths) {
    const added = now.list.filter((b) => b.path === path).length !== before.list.filter((b) => b.path === path).length
    const edited = now.list.some((b) => b.path === path && b.verified === undefined && signature(path) !== old(path))
    if (added || edited) sendBreakpoints(path)
  }
  if (now.exceptions !== before.exceptions) {
    for (const s of run.sessions.values()) {
      if (s.configured) s.dap.request('setExceptionBreakpoints', { filters: filtersOn(s.filters) }).catch(() => {})
    }
  }
})

async function configure(session: Session, done: boolean): Promise<void> {
  const paths = [...new Set(useBreakpoints.getState().list.filter((b) => b.enabled).map((b) => b.path))]
  await Promise.all(paths.map((path) => setBreakpoints(session, path).catch((e) => print('err', errorText(e)))))
  if (session.filters.length > 0) await session.dap.request('setExceptionBreakpoints', { filters: filtersOn(session.filters) })
  if (done) await session.dap.request('configurationDone')
}

async function open(id: number, name: string, request: string, args: Record<string, unknown>): Promise<void> {
  const mine = run!
  let initialized = () => {}
  const ready = new Promise<void>((resolve) => (initialized = resolve))
  const session: Session = {
    id,
    name,
    configured: false,
    filters: [],
    threads: [],
    breakpoints: new Map(),
    dap: new Dap((message) => api().send(id, message), {
      event: (event, body) => (event === 'initialized' ? initialized() : onEvent(mine, session, event, body)),
      request: (command, a) => onRequest(mine, command, a)
    })
  }
  mine.sessions.set(id, session)
  connections.set(id, session.dap)
  publish()
  const caps = await session.dap.request('initialize', {
    clientID: 'meicode', clientName: 'meicode', adapterID: args['type'], linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path',
    supportsRunInTerminalRequest: true, supportsStartDebuggingRequest: true, supportsVariableType: true, supportsVariablePaging: true
  })
  session.filters = caps.exceptionBreakpointFilters ?? []
  if (session.filters.length > 0) set({ filters: session.filters })
  void ready.then(async () => {
    session.configured = true
    await configure(session, !!caps.supportsConfigurationDoneRequest).catch((e) => print('err', errorText(e)))
  })
  // The answer comes only after the configuration is done; a program to build first can take long.
  await session.dap.request(request, args, 120_000)
}

async function onRequest(mine: Run, command: string, args: any): Promise<unknown> {
  if (run !== mine || mine.id === null) throw new Error('The debugger was stopped.')
  if (command === 'runInTerminal') {
    const terminal = await api().terminal(mine.id, args.args, args.cwd, args.env ?? {})
    set({ terminal })
    return {}
  }
  if (command === 'startDebugging') {
    const id = await api().connect(mine.id)
    open(id, String(args.configuration?.name ?? 'child'), args.request, args.configuration).catch((e) => {
      if (run === mine) print('err', errorText(e))
    })
    return {}
  }
  throw new Error(`meicode cannot ${command}.`)
}

function onEvent(mine: Run, session: Session, event: string, body: any): void {
  if (run !== mine) return
  if (event === 'output') {
    if (body.category !== 'telemetry' && typeof body.output === 'string') {
      print(body.category === 'stderr' ? 'err' : body.category === 'console' || body.category === 'important' ? 'info' : 'out', body.output, body.variablesReference)
    }
  } else if (event === 'stopped') {
    void stopped(mine, session, body)
  } else if (event === 'continued') {
    goesOn(session, body.allThreadsContinued === false ? body.threadId : undefined)
  } else if (event === 'thread') {
    if (body.reason === 'exited') {
      session.threads = session.threads.filter((t) => t.id !== body.threadId)
      if (get().focus?.session === session.id && get().focus?.thread === body.threadId) show(nothingShown())
      publish()
    } else {
      void threads(session)
    }
  } else if (event === 'breakpoint') {
    const known = session.breakpoints.get(body.breakpoint?.id)
    if (known) change(known, { verified: !!body.breakpoint.verified, message: body.breakpoint.message, line: body.breakpoint.verified && body.breakpoint.line ? body.breakpoint.line : known.line })
  } else if (event === 'terminated') {
    const [first] = mine.sessions.keys()
    if (session.id === first) return void stopDebug()
    session.dap.close('The session ended.')
    connections.delete(session.id)
    mine.sessions.delete(session.id)
    if (get().focus?.session === session.id) show(nothingShown())
    publish()
    if (mine.sessions.size === 0) void stopDebug()
  }
}

async function threads(session: Session): Promise<void> {
  const answer = await session.dap.request('threads').catch(() => null)
  if (!answer) return
  session.threads = (answer.threads ?? []).map((t: { id: number; name: string }) => ({
    id: t.id, name: t.name, stopped: session.threads.find((old) => old.id === t.id)?.stopped ?? false
  }))
  publish()
}

const anyStopped = () => [...(run?.sessions.values() ?? [])].flatMap((s) => s.threads.filter((t) => t.stopped).map((t) => ({ s, t })))[0]

function show(shown: object): void {
  epoch++
  set({ ...shown, status: anyStopped() ? 'stopped' : 'running' })
}

async function stopped(mine: Run, session: Session, body: { threadId?: number; allThreadsStopped?: boolean; reason?: string; text?: string }): Promise<void> {
  if (!session.threads.some((t) => t.id === body.threadId)) {
    session.threads.push({ id: body.threadId!, name: `Thread ${body.threadId}`, stopped: false })
  }
  session.threads = session.threads.map((t) => ({ ...t, stopped: t.stopped || !!body.allThreadsStopped || t.id === body.threadId }))
  if (body.reason === 'exception' && body.text) print('err', body.text)
  set({ status: 'stopped' })
  await threads(session)
  if (run !== mine) return
  const focus = get().focus
  const looking = focus && mine.sessions.get(focus.session)?.threads.find((t) => t.id === focus.thread)?.stopped
  const thread = body.threadId ?? session.threads[0]?.id
  if ((!looking || (focus.session === session.id && focus.thread === thread)) && thread !== undefined) await focusFrame(session.id, thread)
}

/** `only`: the one thread that goes on; without it, all of the session's. */
function goesOn(session: Session, only?: number): void {
  // Its answer to `continue` can come after the program ended.
  if (run?.sessions.get(session.id) !== session) return
  session.threads = session.threads.map((t) => (only === undefined || t.id === only ? { ...t, stopped: false } : t))
  publish()
  const focus = get().focus
  if (!focus || focus.session !== session.id || (only !== undefined && focus.thread !== only)) return set({ status: anyStopped() ? 'stopped' : 'running' })
  const next = anyStopped()
  // The place stays chosen, so that pause and step know what is meant.
  show({ ...nothingShown(), focus: { ...focus, frame: -1 } })
  if (next) void focusFrame(next.s.id, next.t.id)
}

export async function focusFrame(sessionId: number, thread: number, frame?: number): Promise<void> {
  const mine = run
  const session = mine?.sessions.get(sessionId)
  if (!mine || !session) return
  const now = ++epoch
  const stale = () => now !== epoch || run !== mine
  const answer = await session.dap.request('stackTrace', { threadId: thread, startFrame: 0, levels: FRAMES }).catch(() => null)
  if (stale() || !answer) return
  const frames: Frame[] = (answer.stackFrames ?? []).slice(0, FRAMES).map((f: any) => ({
    id: f.id, name: String(f.name), line: f.line, column: f.column, path: inside(mine.root, f.source?.path),
    source: String(f.source?.name ?? f.source?.path?.split(/[\\/]/).at(-1) ?? ''), subtle: f.presentationHint === 'subtle' || f.presentationHint === 'label'
  }))
  const chosen = frames.find((f) => f.id === frame) ?? frames.find((f) => f.path && !f.subtle) ?? frames[0]
  if (!chosen) return
  set({
    focus: { session: sessionId, thread, frame: chosen.id },
    frames,
    scopes: [],
    at: chosen.path ? { path: chosen.path, line: chosen.line } : null,
    status: 'stopped'
  })
  const scopes = await session.dap.request('scopes', { frameId: chosen.id }).catch(() => ({ scopes: [] }))
  if (stale()) return
  set({ scopes: (scopes.scopes ?? []).map((s: any) => ({ name: String(s.name), ref: s.variablesReference, expensive: !!s.expensive })) })
  await refreshWatches()
}

const focused = (): Session | undefined => run?.sessions.get(get().focus?.session ?? -1) ?? [...(run?.sessions.values() ?? [])].at(-1)

function act(command: string): void {
  const session = focused()
  const focus = get().focus
  if (!session || !focus || get().status !== 'stopped') return
  const answer = session.dap.request(command, { threadId: focus.thread })
  if (command !== 'continue') {
    goesOn(session, focus.thread)
    return void answer.catch((e) => print('err', errorText(e)))
  }
  // It says whether the other threads go on too.
  answer.then(
    (body) => goesOn(session, body.allThreadsContinued === false ? focus.thread : undefined),
    (e) => print('err', errorText(e))
  )
}

export const resume = (): void => act('continue')
export const step = (kind: 'over' | 'in' | 'out'): void => act({ over: 'next', in: 'stepIn', out: 'stepOut' }[kind])

export function pause(): void {
  const session = focused()
  if (!session || get().status !== 'running') return
  const thread = get().focus?.session === session.id ? get().focus!.thread : (session.threads[0]?.id ?? 0)
  session.dap.request('pause', { threadId: thread }).catch((e) => print('err', errorText(e)))
}

const toVariable = (v: any): Variable => ({
  name: String(v.name),
  value: String(v.value ?? '').slice(0, MAX_VALUE),
  ref: v.variablesReference ?? 0,
  ...(v.indexedVariables > PAGE ? { indexed: v.indexedVariables } : {})
})

/** `start`: a page of a long list. */
export async function children(ref: number, start?: number): Promise<Variable[]> {
  const session = focused()
  if (!session) return []
  const answer = await session.dap.request('variables', { variablesReference: ref, ...(start === undefined ? {} : { start, count: PAGE }) })
  return (answer.variables ?? []).slice(0, 1000).map(toVariable)
}

export async function evaluate(expression: string): Promise<void> {
  const session = focused()
  print('in', expression)
  if (!session) return print('err', 'The program is not running.')
  try {
    const frame = get().focus?.frame
    const answer = await session.dap.request('evaluate', { expression, context: 'repl', ...(frame !== undefined && frame >= 0 ? { frameId: frame } : {}) })
    print('out', String(answer.result), answer.variablesReference)
  } catch (e) {
    print('err', errorText(e))
  }
}

async function refreshWatches(): Promise<void> {
  const session = focused()
  const focus = get().focus
  if (!session || !focus || focus.frame < 0) return
  const now = epoch
  const watches = await Promise.all(
    get().watches.map(({ expression }) =>
      session.dap.request('evaluate', { expression, context: 'watch', frameId: focus.frame }).then(
        (a) => ({ expression, value: String(a.result).slice(0, MAX_VALUE), ref: a.variablesReference ?? 0, error: false }),
        (e) => ({ expression, value: errorText(e), ref: 0, error: true })
      )
    )
  )
  // The list may have been edited meanwhile.
  if (now === epoch) set((s) => ({ watches: s.watches.map((w) => watches.find((n) => n.expression === w.expression) ?? w) }))
}

export function setWatches(expressions: string[]): void {
  set((s) => ({ watches: expressions.map((expression) => s.watches.find((w) => w.expression === expression) ?? { expression, value: '', ref: 0, error: false }) }))
  const root = useBreakpoints.getState().root
  if (root) localStorage.setItem(`meicode.watches:${root.toLowerCase()}`, JSON.stringify(expressions))
  void refreshWatches()
}

const OFF = { status: 'off' as const, name: null, sessions: [], terminal: null }

export async function stopDebug(): Promise<void> {
  const mine = run
  if (!mine) return
  run = null
  epoch++
  set({ ...OFF, ...nothingShown() })
  // The ones that do not answer are killed with the adapter.
  await Promise.all(
    [...mine.sessions.values()].map((s) => s.dap.request('disconnect', { terminateDebuggee: !mine.attached }, 2000).catch(() => {}))
  )
  for (const s of mine.sessions.values()) {
    s.dap.close('The debugger was stopped.')
    connections.delete(s.id)
  }
  if (mine.id !== null) await api().stop(mine.id)
  // The adapter's confirmations are over.
  useBreakpoints.setState((s) => ({ list: s.list.map(({ verified: _, message: __, ...b }) => b) }))
}

export async function startDebug(launch: Launch, file: string | null = null): Promise<void> {
  await stopDebug()
  last = { launch, file }
  const mine: Run = { id: null, root: '', attached: launch.request === 'attach', sessions: new Map() }
  run = mine
  set({ ...OFF, ...nothingShown(), status: 'starting', name: launch.name, error: null })
  const fail = async (why: string) => {
    if (run !== mine) return
    await stopDebug()
    set({ error: why })
  }
  try {
    mine.root = await window.meicode.lsp.root()
    const args = await api().resolve(launch, file)
    const python = [args['python']].flat()[0] ?? args['pythonPath']
    if (run !== mine) return
    const result = await api().start(launch.adapter, typeof python === 'string' ? python : undefined)
    if (result === 'untrusted') return await fail(UNTRUSTED)
    if ('missing' in result) return await fail(result.missing)
    // Stopped meanwhile.
    if (run !== mine) return void (await api().stop(result.run))
    mine.id = result.run
    await open(result.session, launch.name, launch.request, args)
    if (run === mine && !anyStopped()) set({ status: 'running' })
  } catch (e) {
    await fail(errorText(e))
  }
}

/** The same file again, whichever tab a stop has brought to the front. */
export async function restartDebug(): Promise<void> {
  if (last) await startDebug(last.launch, last.file)
}

export function connectDebug(): () => void {
  const stops = [
    api().onMessage((id, message) => connections.get(id)?.receive(message)),
    api().onEnd((id, why) => {
      if (run?.id !== id) return
      run.id = null
      for (const s of run.sessions.values()) s.dap.close(why)
      void stopDebug().then(() => set({ error: why }))
    }),
    api().onLog((id, text) => {
      if (run?.id === id) print('err', `${text}\n`)
    })
  ]
  return () => stops.forEach((stop) => stop())
}
