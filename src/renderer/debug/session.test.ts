// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest'
import type { Launch } from '../../shared/launch'
import { toggle, useBreakpoints } from './breakpoints'
import { Dap } from './protocol'
import { children, connectDebug, evaluate, focusFrame, pause, restartDebug, resume, setWatches, startDebug, step, stopDebug } from './session'
import { useDebug } from './state'

type Msg = { seq: number; type: string; command?: string; arguments?: any; request_seq?: number; success?: boolean; body?: any }

let sent: [number, string, any][] = []
const seqs: [string, number][] = []
const replySeq = (command: string) => seqs.filter(([c]) => c === command).at(-1)![1]
let replies: [number, Msg][] = []
let message: (session: number, m: unknown) => void
let ended: (run: number, why: string) => void
let nextSession = 1
let seq = 0
/** What an adapter answers; undefined: nothing at all. */
let script: (session: number, command: string, args: any) => unknown
const api = {
  resolve: vi.fn(async (launch: Launch) => ({ ...launch.config, program: 'E:\\ws\\a.js' })),
  start: vi.fn(async () => ({ run: 1, session: nextSession++ }) as unknown),
  connect: vi.fn(async () => nextSession++),
  stop: vi.fn(async () => {}),
  terminal: vi.fn(async () => 7),
  send: (session: number, m: Msg) => {
    if (m.type === 'response') return void replies.push([session, m])
    sent.push([session, m.command!, m.arguments])
    seqs.push([m.command!, m.seq])
    const body = script(session, m.command!, m.arguments)
    if (body === undefined) return
    const failed = body instanceof Error
    queueMicrotask(() => message(session, { seq: ++seq, type: 'response', request_seq: m.seq, command: m.command, success: !failed, body: failed ? { error: { format: body.message } } : body }))
  },
  onMessage: (cb: typeof message) => ((message = cb), () => {}),
  onEnd: (cb: typeof ended) => ((ended = cb), () => {}),
  onLog: () => () => {}
}
let root = 'E:\\ws'
window.meicode = { debug: api, lsp: { root: async () => root } } as never

const event = (session: number, name: string, body: unknown = {}) => message(session, { seq: ++seq, type: 'event', event: name, body })
const reverse = (session: number, command: string, args: unknown) => message(session, { seq: ++seq, type: 'request', command, arguments: args })
const commands = (session?: number) => sent.filter(([s]) => session === undefined || s === session).map(([, c]) => c)
const tick = () => new Promise((r) => setTimeout(r, 30))
const launch: Launch = { name: 'A', adapter: 'js', request: 'launch', config: { type: 'pwa-node', name: 'A' } }

const frame = (id: number, path: string | null, line = 3) => ({ id, name: `f${id}`, line, column: 1, ...(path ? { source: { path, name: 'a.js' } } : { presentationHint: 'subtle' }) })
const answers: Record<string, (args: any) => unknown> = {
  initialize: () => ({ supportsConfigurationDoneRequest: true, exceptionBreakpointFilters: [{ filter: 'uncaught', label: 'Uncaught', default: true }, { filter: 'all', label: 'All', default: false }] }),
  setBreakpoints: (a) => ({ breakpoints: a.breakpoints.map((b: any, i: number) => ({ id: i + 1, verified: true, line: b.line === 9 ? 10 : b.line })) }),
  setExceptionBreakpoints: () => ({}),
  configurationDone: () => ({}),
  launch: () => ({}),
  threads: () => ({ threads: [{ id: 1, name: 'main' }, { id: 2, name: 'other' }] }),
  stackTrace: (a) => ({ stackFrames: [frame(10 * a.threadId, null), frame(10 * a.threadId + 1, 'e:\\ws\\src\\a.js')], totalFrames: 2 }),
  scopes: (a) => ({ scopes: [{ name: 'Locals', variablesReference: a.frameId, expensive: false }] }),
  variables: (a) => ({ variables: [{ name: 'x', value: '1'.repeat(20_000), variablesReference: 0 }, { name: 'start', value: String(a.start), variablesReference: 5, indexedVariables: 1000 }] }),
  evaluate: (a) => (a.expression === 'bad' ? new Error('bad is not defined') : { result: `=${a.expression}`, variablesReference: 0 }),
  continue: () => ({}),
  next: () => ({}),
  stepIn: () => ({}),
  stepOut: () => ({}),
  pause: () => ({}),
  disconnect: () => ({})
}
/** Starts a run; the adapter says `initialized` after `launch`, like the real ones. */
async function started(session = nextSession) {
  const starting = startDebug(launch)
  await vi.waitFor(() => expect(commands(session)).toContain('launch'))
  event(session, 'initialized')
  await starting
  await tick()
}

connectDebug()
beforeEach(async () => {
  root = 'E:\\ws'
  await stopDebug()
  sent = []
  replies = []
  nextSession = 1
  localStorage.clear()
  useBreakpoints.setState({ root: 'E:\\ws', list: [], exceptions: {} })
  useDebug.setState({ console: [], watches: [], error: null })
  script = (_s, command, args) => answers[command]?.(args)
  api.start.mockImplementation(async () => ({ run: 1, session: nextSession++ }))
})

test('the order of a start, with breakpoints and exception filters', async () => {
  toggle('src/a.js', 9)
  toggle('b.js', 2)
  await started()
  expect(commands()).toEqual(['initialize', 'launch', 'setBreakpoints', 'setBreakpoints', 'setExceptionBreakpoints', 'configurationDone'])
  expect(sent[2]![2]).toEqual({ source: { path: 'E:\\ws\\src\\a.js', name: 'a.js' }, breakpoints: [{ line: 9 }] })
  expect(sent[4]![2]).toEqual({ filters: ['uncaught'] })
  expect(useDebug.getState()).toMatchObject({ status: 'running', name: 'A' })
  // The adapter moved it.
  expect(useBreakpoints.getState().list.map((b) => [b.line, b.verified])).toEqual([[10, true], [2, true]])
  event(1, 'initialized')
  await tick()
  expect(commands().filter((c) => c === 'configurationDone')).toHaveLength(1)
  toggle('b.js', 4)
  await tick()
  expect(sent.at(-1)).toEqual([1, 'setBreakpoints', { source: { path: 'E:\\ws\\b.js', name: 'b.js' }, breakpoints: [{ line: 2 }, { line: 4 }] }])
})

test('a stop shows the first frame with a source, its scopes and the watches', async () => {
  setWatches(['y', 'bad'])
  await started()
  event(1, 'stopped', { reason: 'breakpoint', threadId: 1 })
  await tick()
  const s = useDebug.getState()
  expect(s.status).toBe('stopped')
  expect(s.focus).toEqual({ session: 1, thread: 1, frame: 11 })
  expect(s.frames.map((f) => [f.id, f.path])).toEqual([[10, null], [11, 'src/a.js']])
  expect(s.at).toEqual({ path: 'src/a.js', line: 3 })
  expect(s.scopes).toEqual([{ name: 'Locals', ref: 11, expensive: false }])
  expect(s.watches).toEqual([{ expression: 'y', value: '=y', ref: 0, error: false }, { expression: 'bad', value: 'bad is not defined', ref: 0, error: true }])
  expect(s.sessions[0]!.threads).toEqual([{ id: 1, name: 'main', stopped: true }, { id: 2, name: 'other', stopped: false }])
  const vars = await children(11)
  expect(vars[0]!.value).toHaveLength(10_000)
  expect(vars[1]).toMatchObject({ ref: 5, indexed: 1000 })
  await children(5, 200)
  expect(sent.at(-1)![2]).toEqual({ variablesReference: 5, start: 200, count: 100 })

  await focusFrame(1, 1, 10)
  expect(useDebug.getState()).toMatchObject({ focus: { frame: 10 }, at: null })
  step('over')
  step('in')
  expect(commands().filter((c) => c === 'next')).toHaveLength(1)
  expect(useDebug.getState()).toMatchObject({ status: 'running', frames: [], scopes: [], at: null, focus: { thread: 1 } })
  expect(useDebug.getState().watches[0]!.value).toBe('')
})

test('an answer that comes after continuing is dropped', async () => {
  await started()
  script = (_s, command, args) => (command === 'stackTrace' ? undefined : answers[command]?.(args))
  event(1, 'stopped', { reason: 'step', threadId: 1 })
  await tick()
  const asked = sent.find(([, c]) => c === 'stackTrace')!
  event(1, 'continued', { threadId: 1, allThreadsContinued: true })
  message(1, { seq: ++seq, type: 'response', request_seq: 99999, success: true, body: {} })
  expect(asked).toBeDefined()
  expect(useDebug.getState()).toMatchObject({ status: 'running', frames: [] })
})

test('the view stays with a stopped thread, and moves when that one goes on', async () => {
  await started()
  event(1, 'stopped', { threadId: 1, reason: 'breakpoint' })
  await tick()
  event(1, 'stopped', { threadId: 2, reason: 'breakpoint' })
  await tick()
  expect(useDebug.getState().focus!.thread).toBe(1)
  script = (_s, command, args) => (command === 'continue' ? { allThreadsContinued: false } : answers[command]?.(args))
  resume()
  await tick()
  expect(useDebug.getState()).toMatchObject({ status: 'stopped', focus: { thread: 2 } })
  script = (_s, command, args) => answers[command]?.(args)
  resume()
  await tick()
  expect(useDebug.getState().status).toBe('running')
  pause()
  await tick()
  expect(sent.at(-1)).toEqual([1, 'pause', { threadId: 2 }])
})

test('the console: output, expressions, ANSI and its length', async () => {
  await started()
  event(1, 'output', { category: 'stdout', output: '\x1b[31mred\x1b[0m\n' })
  event(1, 'output', { category: 'telemetry', output: 'no' })
  event(1, 'output', { category: 'stderr', output: '<b>x</b>\n' })
  await evaluate('1 + 1')
  await evaluate('bad')
  await tick()
  expect(useDebug.getState().console.slice(-6).map((l) => [l.kind, l.text])).toEqual([
    ['out', 'red\n'], ['err', '<b>x</b>\n'], ['in', '1 + 1'], ['out', '=1 + 1'], ['in', 'bad'], ['err', 'bad is not defined']
  ])
  for (let i = 0; i < 6000; i++) event(1, 'output', { output: 'y\n' })
  await tick()
  expect(useDebug.getState().console).toHaveLength(5000)
})

test('child sessions: the program asks for them, and the run ends with the root', async () => {
  await started()
  reverse(1, 'startDebugging', { request: 'launch', configuration: { type: 'pwa-node', name: 'child', __pendingTargetId: 'p' } })
  await vi.waitFor(() => expect(commands(2)).toContain('launch'))
  expect(replies).toContainEqual([1, expect.objectContaining({ command: 'startDebugging', success: true })])
  event(2, 'initialized')
  await tick()
  event(2, 'stopped', { threadId: 1, reason: 'breakpoint' })
  await tick()
  expect(useDebug.getState().sessions.map((s) => s.name)).toEqual(['A', 'child'])
  expect(useDebug.getState().focus!.session).toBe(2)
  event(2, 'terminated')
  await tick()
  expect(useDebug.getState()).toMatchObject({ status: 'running', focus: null })
  expect(useDebug.getState().sessions).toHaveLength(1)
  event(1, 'terminated')
  await tick()
  expect(useDebug.getState()).toMatchObject({ status: 'off', sessions: [] })
  expect(api.stop).toHaveBeenCalledWith(1)
})

test('a terminal is asked for', async () => {
  await started()
  reverse(1, 'runInTerminal', { args: ['node', 'a b.js'], cwd: 'E:\\ws', env: { A: '1', B: null } })
  await tick()
  expect(api.terminal).toHaveBeenCalledWith(1, ['node', 'a b.js'], 'E:\\ws', { A: '1', B: null })
  expect(useDebug.getState().terminal).toBe(7)
  reverse(1, 'nonsense', {})
  await tick()
  expect(replies.at(-1)![1]).toMatchObject({ command: 'nonsense', success: false })
})

test('a start that fails says why', async () => {
  api.start.mockResolvedValueOnce({ missing: 'Install Node.js.' })
  await startDebug(launch)
  expect(useDebug.getState()).toMatchObject({ status: 'off', error: 'Install Node.js.' })
  api.start.mockResolvedValueOnce('untrusted')
  await startDebug(launch)
  expect(useDebug.getState().error).toBe('This folder is not trusted, so nothing in it can be run.')
  api.resolve.mockRejectedValueOnce(new Error('meicode cannot replace ${input:x} in launch.json.'))
  await startDebug(launch)
  expect(useDebug.getState().error).toContain('${input:x}')
  script = (_s, command, args) => (command === 'launch' ? new Error('Cannot find program a.js') : answers[command]?.(args))
  await startDebug(launch)
  expect(useDebug.getState()).toMatchObject({ status: 'off', error: 'Cannot find program a.js' })
  expect(api.stop).toHaveBeenCalled()
})

test('stop while starting, an adapter that ends, and restart', async () => {
  let give!: (v: unknown) => void
  api.start.mockImplementationOnce(() => new Promise((r) => (give = r)))
  const starting = startDebug(launch)
  await vi.waitFor(() => expect(give).toBeDefined())
  expect(useDebug.getState().status).toBe('starting')
  await stopDebug()
  give({ run: 5, session: 50 })
  await starting
  expect(api.stop).toHaveBeenCalledWith(5)
  expect(sent).toEqual([])
  expect(useDebug.getState().status).toBe('off')

  await started()
  ended(1, 'The debug adapter ended.')
  await tick()
  expect(useDebug.getState()).toMatchObject({ status: 'off', error: 'The debug adapter ended.' })

  await started()
  const restarting = restartDebug()
  await vi.waitFor(() => expect(commands(3)).toContain('launch'))
  expect(commands(2)).toContain('disconnect')
  expect(sent.find(([s, c]) => s === 2 && c === 'disconnect')![2]).toEqual({ terminateDebuggee: true })
  event(3, 'initialized')
  await restarting
  expect(useDebug.getState()).toMatchObject({ status: 'running', error: null })
})

test('a request is given up after its time', async () => {
  const out: unknown[] = []
  const dap = new Dap((m) => out.push(m), { event: () => {}, request: async () => ({}) })
  await expect(dap.request('slow', {}, 20)).rejects.toThrow('did not answer')
  const waiting = dap.request('later')
  dap.close('The debug adapter ended.')
  await expect(waiting).rejects.toThrow('ended')
  await expect(dap.request('after')).rejects.toThrow('ended')
  expect(out).toHaveLength(2)
})

test('an answer to continue that comes after the program ended leaves the run off', async () => {
  await started()
  event(1, 'stopped', { reason: 'breakpoint', threadId: 1 })
  await tick()
  script = (_s, command, args) => (command === 'continue' ? undefined : answers[command]?.(args))
  resume()
  const asked = replySeq('continue')
  const ending = stopDebug()
  message(1, { seq: ++seq, type: 'response', request_seq: asked, command: 'continue', success: true, body: {} })
  await ending
  await tick()
  expect(useDebug.getState().status).toBe('off')
})

test('a path written with either slash is inside the folder, one beside it is not', async () => {
  script = (_s, command, args) =>
    command === 'stackTrace' ? { stackFrames: [frame(1, 'E:\\ws2\\x.js'), frame(2, 'E:\\ws/src/a.js')] } : answers[command]?.(args)
  await started()
  event(1, 'stopped', { reason: 'breakpoint', threadId: 1 })
  await tick()
  expect(useDebug.getState().frames.map((f) => f.path)).toEqual([null, 'src/a.js'])
})

test('the exception filters stay to be ticked after a run', async () => {
  await started()
  await stopDebug()
  expect(useDebug.getState().filters.map((f) => f.filter)).toEqual(['uncaught', 'all'])
})

test('restart debugs the file the run was started with', async () => {
  const starting = startDebug(launch, 'a.js')
  await vi.waitFor(() => expect(commands(1)).toContain('launch'))
  event(1, 'initialized')
  await starting
  const again = restartDebug()
  await vi.waitFor(() => expect(commands(2)).toContain('launch'))
  event(2, 'initialized')
  await again
  expect(api.resolve.mock.calls.at(-1)).toEqual([launch, 'a.js'])
})

test('in a container the adapter is told posix paths, and its frames are read back from them', async () => {
  root = '/workspaces/p'
  toggle('src/a.js', 9)
  script = (_s, command, args) => (command === 'stackTrace' ? { stackFrames: [frame(1, '/workspaces/p/src/a.js'), frame(2, '/workspaces/p2/x.js'), frame(3, '/workspaces/p/../etc/x')] } : answers[command]?.(args))
  await started()
  expect(sent.find(([, c]) => c === 'setBreakpoints')![2]).toMatchObject({ source: { path: '/workspaces/p/src/a.js' } })
  event(1, 'stopped', { reason: 'breakpoint', threadId: 1 })
  await vi.waitFor(() => expect(useDebug.getState().frames.map((f) => f.path)).toEqual(['src/a.js', null, null]))
})
