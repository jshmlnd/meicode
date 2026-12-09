// A debug adapter for tests. `node fakeAdapter.mjs <pipe>` is a server like js-debug's;
// `-m debugpy.adapter` talks over input and output like debugpy. It "runs" the program file line by line:
//   name = value | print text | loop | throw | worker | input | anything else does nothing
import { appendFileSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'

const args = process.argv.slice(2)
if (args[0] === '-c') process.exit(0)
const log = (entry) => process.env.FAKE_LOG && appendFileSync(process.env.FAKE_LOG, JSON.stringify(entry) + '\n')
log({ start: process.pid, args })

let root = null
const waiting = new Map() // __pendingTargetId: the launch arguments

function session(input, output) {
  let seq = 1
  let buffer = Buffer.alloc(0)
  const send = (m) => {
    const body = Buffer.from(JSON.stringify({ seq: seq++, ...m }))
    output.write(`Content-Length: ${body.length}\r\n\r\n`)
    output.write(body)
  }
  const event = (name, body) => send({ type: 'event', event: name, body })
  const state = { send, event, breakpoints: new Map(), filters: [], vars: {}, lines: [], at: 0, program: null, stopped: false, timer: null }
  input.on('data', (data) => {
    buffer = Buffer.concat([buffer, data])
    for (;;) {
      const end = buffer.indexOf('\r\n\r\n')
      if (end < 0) return
      const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, end).toString())[1])
      if (buffer.length < end + 4 + length) return
      const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString())
      buffer = buffer.subarray(end + 4 + length)
      log({ heard: message.command, arguments: message.arguments })
      if (message.type === 'request') handle(state, message)
    }
  })
  return state
}

const code = (s, n) => s.lines[n - 1]?.trim() && !s.lines[n - 1].trim().startsWith('#')

function stop(s, reason, text) {
  clearTimeout(s.timer)
  s.stopped = true
  s.event('stopped', { reason, threadId: 1, allThreadsStopped: true, ...(text ? { text } : {}) })
}

function out(s, text) {
  ;(root ?? s).event('output', { category: 'stdout', output: `${text}\n` })
}

/** Runs until a breakpoint, or `steps` lines. */
function run(s, steps = Infinity, first = false) {
  s.stopped = false
  let done = 0
  while (s.at <= s.lines.length) {
    const point = s.breakpoints.get(s.at)
    const hit = point && (!point.condition || evaluate(s, point.condition) === 'true')
    if ((done >= steps || (hit && (done > 0 || first))) && code(s, s.at)) {
      if (hit && point.logMessage) out(s, point.logMessage.replace(/\{(\w+)\}/g, (_, n) => s.vars[n]))
      else return stop(s, hit ? 'breakpoint' : 'step')
    }
    const line = s.lines[s.at - 1]?.trim() ?? ''
    const set = /^(\w+) = (.*)$/.exec(line)
    if (set) s.vars[set[1]] = set[2]
    else if (line.startsWith('print ')) out(s, line.slice(6))
    else if (line === 'loop') return void (s.timer = setTimeout(() => run(s, steps), 100))
    else if (line === 'throw' && s.filters.includes('uncaught')) {
      s.at++
      return stop(s, 'exception', 'Boom')
    } else if (line === 'worker' && root) {
      const id = `w${Math.random()}`
      waiting.set(id, { program: s.program, only: 'print in the worker' })
      s.send({ type: 'request', command: 'startDebugging', arguments: { request: 'launch', configuration: { type: 'pwa-node', name: 'worker', __pendingTargetId: id } } })
    }
    if (code(s, s.at)) done++
    s.at++
  }
  s.event('terminated', {})
  if (root && s !== root) root.event('terminated', {})
}

function evaluate(s, expression) {
  const same = /^(\w+) == (.+)$/.exec(expression)
  if (same) return String(s.vars[same[1]] === same[2])
  if (expression === 'big') return '[…]'
  return s.vars[expression]
}

const variable = (name, value, variablesReference = 0) => ({ name, value, variablesReference })

function handle(s, { seq, command, arguments: a = {} }) {
  const ok = (body = {}) => s.send({ type: 'response', request_seq: seq, command, success: true, body })
  const fail = (format) => s.send({ type: 'response', request_seq: seq, command, success: false, body: { error: { id: 1, format } } })
  switch (command) {
    case 'initialize':
      return ok({
        supportsConfigurationDoneRequest: true, supportsConditionalBreakpoints: true, supportsLogPoints: true, supportsHitConditionalBreakpoints: true,
        exceptionBreakpointFilters: [{ filter: 'uncaught', label: 'Uncaught Exceptions', default: true }, { filter: 'all', label: 'All Exceptions', default: false }]
      })
    case 'launch':
    case 'attach': {
      s.launch = { seq, command }
      const child = a.__pendingTargetId ? waiting.get(a.__pendingTargetId) : null
      s.program = child?.program ?? a.program
      s.only = child?.only
      s.arguments = a
      return void s.event('initialized')
    }
    case 'setBreakpoints': {
      if (!s.lines.length && s.program) s.lines = readFileSync(s.program, 'utf8').split(/\r?\n/)
      const lines = s.lines.length ? s.lines : readFileSync(a.source.path, 'utf8').split(/\r?\n/)
      const mine = a.source.path.toLowerCase() === s.program?.toLowerCase()
      const breakpoints = a.breakpoints.map((b) => {
        let line = b.line
        while (line <= lines.length && !code({ lines }, line)) line++
        if (line > lines.length) return { verified: false, line: b.line, message: 'No code here.' }
        if (mine) s.breakpoints.set(line, b)
        return { verified: true, line }
      })
      if (mine) for (const [line] of s.breakpoints) if (!breakpoints.some((b) => b.verified && b.line === line)) s.breakpoints.delete(line)
      return ok({ breakpoints })
    }
    case 'setExceptionBreakpoints':
      s.filters = a.filters
      return ok()
    case 'configurationDone': {
      ok()
      s.send({ type: 'response', request_seq: s.launch.seq, command: s.launch.command, success: true, body: {} })
      if (root === null && args[0] !== '-m' && !s.arguments.__pendingTargetId) {
        // Like js-debug: the program lives in a session of its own.
        root = s
        const id = 'main'
        waiting.set(id, { program: s.program })
        if (s.arguments.console === 'integratedTerminal') {
          s.send({ type: 'request', command: 'runInTerminal', arguments: { kind: 'integrated', cwd: s.arguments.cwd, args: ['node', '-e', 'process.stdin.once("data", (d) => console.log("typed " + d))'], env: { FAKE_LOG: null } } })
        }
        return void s.send({ type: 'request', command: 'startDebugging', arguments: { request: 'launch', configuration: { type: 'pwa-node', name: 'program', __pendingTargetId: id } } })
      }
      s.lines = readFileSync(s.program, 'utf8').split(/\r?\n/)
      if (s.only) s.lines = [s.only]
      s.at = 1
      s.event('thread', { reason: 'started', threadId: 1 })
      return void setTimeout(() => run(s, Infinity, true), 20)
    }
    case 'threads':
      return ok({ threads: [{ id: 1, name: s.arguments?.__pendingTargetId ?? 'MainThread' }] })
    case 'stackTrace':
      return ok({ stackFrames: [{ id: 100, name: 'here', line: s.at, column: 1, source: { path: s.program[0].toLowerCase() + s.program.slice(1) } }, { id: 101, name: 'internal', line: 1, column: 1, presentationHint: 'subtle' }], totalFrames: 2 })
    case 'scopes':
      return ok({ scopes: [{ name: 'Locals', variablesReference: 1000, expensive: false }, { name: 'Globals', variablesReference: 1001, expensive: true }] })
    case 'variables': {
      if (a.variablesReference === 1000) return ok({ variables: [...Object.entries(s.vars).map(([k, v]) => variable(k, v)), { ...variable('big', '[…]', 2000), indexedVariables: 250 }] })
      if (a.variablesReference === 2000) {
        const start = a.start ?? 0
        return ok({ variables: Array.from({ length: Math.min(a.count ?? 250, 250 - start) }, (_, i) => variable(String(start + i), String(start + i))) })
      }
      return ok({ variables: [variable('process', 'node')] })
    }
    case 'evaluate': {
      const result = evaluate(s, a.expression)
      if (a.expression === 'slow') return
      return result === undefined ? fail(`${a.expression} is not defined`) : ok({ result, variablesReference: a.expression === 'big' ? 2000 : 0 })
    }
    case 'continue':
      ok({ allThreadsContinued: true })
      s.event('continued', { threadId: 1 })
      return void run(s)
    case 'next':
    case 'stepIn':
    case 'stepOut':
      ok()
      s.event('continued', { threadId: 1 })
      return void run(s, 1)
    case 'pause':
      ok()
      return stop(s, 'pause')
    case 'disconnect':
    case 'terminate':
      clearTimeout(s.timer)
      return ok()
    default:
      return fail(`unknown ${command}`)
  }
}

if (args[0] === '-m') {
  session(process.stdin, process.stdout)
  process.stdin.on('end', () => process.exit())
} else {
  createServer((socket) => {
    socket.on('error', () => {})
    session(socket, socket)
  }).listen(args[0], () => console.log(`Debug server listening at ${args[0]}`))
}
