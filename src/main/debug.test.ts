import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { expect, test, vi } from 'vitest'
import type { DebugEvent, DebuggerId } from '../shared/api'
import { Dap, type Json } from './dap'
import { complete, Debugging, pythonOf } from './debug'
import { untar } from './debuggers'
import { tempFolder } from './testing'

vi.mock('electron', () => ({ app: {}, net: {}, ipcMain: {} }))
vi.mock('./ipc', () => ({ handle: () => {}, rootOf: () => '' }))
vi.mock('./windows', () => ({ send: () => {} }))

const frame = (m: Json) => {
  const body = Buffer.from(JSON.stringify(m))
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body])
}

test('messages arrive in any pieces, and a closed debugger leaves nobody waiting', async () => {
  const [input, output] = [new PassThrough(), new PassThrough()]
  const events: unknown[] = []
  const onClose = vi.fn()
  const dap = new Dap(input, output, { onEvent: (name, body) => events.push([name, body]), onRequest: () => { throw new Error('no') }, onClose })
  const [good, bad, never] = [dap.request('a'), dap.request('b'), dap.request('c')]
  const bytes = Buffer.concat([
    frame({ type: 'event', event: 'x', body: { text: 'é' } }),
    frame({ type: 'response', request_seq: 1, success: true, body: { n: 1 } }),
    frame({ type: 'response', request_seq: 2, success: false, message: 'short', body: { error: { format: 'No {a} in {b}', variables: { a: 'file' } } } }),
    frame({ type: 'request', seq: 9, command: 'runInTerminal' })
  ])
  for (const byte of bytes) input.write(Buffer.from([byte]))
  await expect(good).resolves.toEqual({ n: 1 })
  await expect(bad).rejects.toThrow('No file in {b}')
  expect(events).toEqual([['x', { text: 'é' }]])
  await vi.waitFor(() => expect(String(output.read())).toContain('"success":false,"message":"no"'))
  input.end()
  await expect(never).rejects.toThrow('has stopped')
  await expect(dap.request('d')).rejects.toThrow('has stopped')
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('what a debugger is told', () => {
  const root = tempFolder({ '.venv/Scripts/python.exe': '' })
  expect(complete('js', root, { program: '${workspaceFolder}/src/a.js', args: ['${workspaceRoot}'], env: { A: '1' }, type: 'node', console: 'integratedTerminal' })).toMatchObject({
    type: 'pwa-node', request: 'launch', program: join(root, 'src/a.js'), args: [root], cwd: root, console: 'internalConsole', env: { A: '1', ELECTRON_RUN_AS_NODE: null }
  })
  expect(complete('python', root, { request: 'attach', cwd: 'sub', subProcess: true })).toMatchObject({ type: 'python', request: 'attach', cwd: 'sub', subProcess: false })
  // In a container.
  expect(complete('python', '/workspaces/p', { program: '${workspaceFolder}/src/a.py' })).toMatchObject({ program: '/workspaces/p/src/a.py', cwd: '/workspaces/p' })
  expect(pythonOf(root, {})).toBe(join(root, '.venv/Scripts/python.exe'))
  expect(pythonOf(root, { python: 'C:/p.exe' })).toBe('C:/p.exe')
  expect(pythonOf(tempFolder(), {})).toBeNull()
})

test('a tar gives its files, and damage is noticed', () => {
  const header = (name: string, size: number, type: string) => {
    const h = Buffer.alloc(512)
    h.write(name, 0)
    h.write(size.toString(8).padStart(11, '0'), 124)
    h.write(type, 156)
    return h
  }
  const tar = Buffer.concat([header('d/', 0, '5'), header('d/a.txt', 2, '0'), Buffer.from('hi'.padEnd(512, '\0')), header('link', 0, '2'), Buffer.alloc(1024)])
  expect([...untar(tar)].map(([n, b]) => [n, b.toString()])).toEqual([['d/a.txt', 'hi']])
  expect(() => [...untar(tar.subarray(0, 1025))]).toThrow('damaged')
  expect(() => [...untar(header('x', 0, 'L'))]).toThrow('too long')
})

const PROGRAMS = {
  'a.js': 'function add(x, y) {\n  const sum = x + y\n  return sum\n}\nconsole.log("got", add(1, 2), process.env.ELECTRON_RUN_AS_NODE)\n',
  'a.ts': 'const add = (x: number, y: number): number => {\n  const sum = x + y\n  return sum\n}\nconsole.log("got", add(1, 2), undefined)\n',
  'a.py': 'def add(x, y):\n    sum = x + y\n    return sum\n\nprint("got", add(1, 2), "undefined")\n',
  'loop.js': 'require("fs").writeFileSync("pid", String(process.pid))\nsetInterval(() => {}, 50)\n',
  'loop.py': 'import os, time\nopen("pid", "w").write(str(os.getpid()))\nwhile True:\n    time.sleep(0.05)\n',
  'bad.js': 'throw new Error("oh no")\n', 'bad.py': 'raise ValueError("oh no")\n'
}
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

/** The real debuggers, unpacked as meicode does it: MEICODE_DEBUGGERS=<profile>/debuggers npm test */
const REAL = process.env['MEICODE_DEBUGGERS']
function begin(id: DebuggerId, file: string, lines: number[], cmd?: string[], workspace?: string) {
  const root = realpathSync.native(tempFolder(PROGRAMS))
  const [exe, ...args] = cmd ?? (id === 'js' ? ['node', join(REAL!, 'js-1.151.0/js-debug/src/dapDebugServer.js'), '0', '127.0.0.1'] : ['python', join(REAL!, 'python-1.8.23/debugpy/adapter')])
  const events: DebugEvent[] = []
  const run = new Debugging(root, spawn(exe!, args), id, { [file]: lines }, (e) => events.push(e), workspace ? { cli: '', root, workspace, name: '' } : undefined)
  const stop = () => vi.waitFor(() => {
    const e = events.findLast((x) => x.type === 'stopped')
    if (e?.type !== 'stopped') throw new Error(`not stopped: ${JSON.stringify(events)}`)
    events.splice(events.indexOf(e), 1)
    return e
  }, 15_000)
  const end = () => vi.waitFor(() => expect(events.at(-1)?.type).toBe('ended'), 15_000)
  return { root, events, run, stop, end, started: run.start(complete(id, workspace ?? root, { program: workspace ? `${workspace}/${file}` : join(root, file) })) }
}

test('a debugger that is missing or breaks says why', async () => {
  const missing = begin('python', 'a.py', [], ['no-such-program-here'])
  await expect(missing.started).rejects.toThrow('Python was not found')
  const broken = begin('js', 'a.js', [], ['node', '-e', 'console.error("first\\nlast words"); process.exit(1)'])
  await expect(broken.started).rejects.toThrow('last words')
  expect(broken.events).toEqual([{ type: 'ended' }])
  await expect(begin('js', 'a.js', [], ['node', '-e', 'throw new TypeError("the reason")']).started).rejects.toThrow('TypeError: the reason')
})

test('with a debugger that only pretends', async () => {
  const fake = ['node', join(import.meta.dirname, '../../e2e/fakeDebugger.cjs')]
  const { run, events, stop, end, started, root } = begin('js', 'a.js', [2], fake)
  await started
  const { session, thread } = await stop()
  expect(await run.stack(session, thread)).toEqual([
    { id: 1, name: 'work', path: 'a.js', source: 'a.js', line: 2, column: 1, label: false },
    { id: 2, name: 'outside', path: null, source: 'x', line: 9, column: 1, label: false }
  ])
  await expect(run.evaluate(session, 'bad')).rejects.toThrow('bad is not defined')
  await expect(run.setBreakpoints('../out.js', [1])).rejects.toThrow('outside')
  await run.stop(true)
  await end()
  await expect(run.stack(session, thread)).rejects.toThrow('has ended')
  expect(events.filter((e) => e.type === 'ended')).toHaveLength(1)

  mkdirSync(join(root, 'x'))
  writeFileSync(join(root, 'x/fail.js'), '')
  await expect(begin('js', 'fail.js', [], fake).started).rejects.toThrow('No luck')
})

test('a debugger in a container is told its own paths, and its frames are found in the folder', async () => {
  const fake = ['node', join(import.meta.dirname, '../../e2e/fakeDebugger.cjs')]
  const { run, stop, end, started } = begin('js', 'a.js', [2], fake, '/workspaces/p')
  await started
  // It only stops where the breakpoint's path is the one of the program.
  const { session, thread } = await stop()
  expect((await run.stack(session, thread)).map((f) => f.path)).toEqual(['a.js', null])
  await run.stop(true)
  await end()
})

test.skipIf(!REAL).concurrent.each([['js', 'a.js'], ['js', 'a.ts'], ['python', 'a.py']] as const)('real: %s %s stops, steps and ends', async (id, file) => {
  const { run, events, stop, end, started } = begin(id, file, [2])
  await started
  const { session, thread } = await stop()
  const [top] = await run.stack(session, thread)
  expect(top).toMatchObject({ path: file, line: 2 })
  const [scope] = await run.scopes(session, top!.id)
  expect(await run.variables(session, scope!.ref)).toEqual(expect.arrayContaining([{ name: 'x', value: '1', ref: 0 }]))
  expect((await run.evaluate(session, 'x + 41', top!.id)).value).toBe('42')
  await run.step('next', session, thread)
  await stop()
  expect((await run.stack(session, thread))[0]!.line).toBe(3)
  await run.step('continue', session, thread)
  await end()
  expect(events.map((e) => (e.type === 'output' ? e.text : '')).join('')).toContain('got 3 undefined')
}, 40_000)

test.skipIf(!REAL).concurrent.each([['js', 'loop.js'], ['python', 'loop.py']] as const)('real: %s pauses, takes a new breakpoint, and stopping ends the program', async (id, file) => {
  const { root, run, stop, end, started } = begin(id, file, [])
  await started
  await vi.waitFor(() => expect(existsSync(join(root, 'pid'))).toBe(true), 10_000)
  await run.step('pause')
  const { session, thread } = await stop()
  if (id === 'python') {
    await run.setBreakpoints(file, [4])
    await run.step('continue', session, thread)
    await stop()
  }
  const { readFileSync } = await import('node:fs')
  const pid = Number(readFileSync(join(root, 'pid'), 'utf8'))
  expect(alive(pid)).toBe(true)
  const from = performance.now()
  await run.stop(true)
  // Not by running into the time limit.
  expect(performance.now() - from).toBeLessThan(900)
  await end()
  await vi.waitFor(() => expect(alive(pid)).toBe(false), 5000)
}, 40_000)

test.skipIf(!REAL).concurrent.each([['js', 'bad.js'], ['python', 'bad.py']] as const)('real: an error in a %s program is shown', async (id, file) => {
  const { run, events, end, started } = begin(id, file, [])
  await started.catch(() => {})
  if (id === 'python') {
    await vi.waitFor(() => expect(events.some((e) => e.type === 'stopped' && e.reason === 'exception')).toBe(true), 15_000)
    const e = events.find((x) => x.type === 'stopped')!
    if (e.type === 'stopped') await run.step('continue', e.session, e.thread)
  }
  await end()
  expect(JSON.stringify(events)).toContain('oh no')
}, 40_000)
