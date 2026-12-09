import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { type AdapterRun, startAdapter, type StartOptions, terminalCommand } from './debug'
import { spawnPty } from './spawn'
import { tempFolder } from './testing'

const FAKE = resolve('e2e/fakeAdapter.mjs')
const runs: AdapterRun[] = []
afterEach(() => runs.splice(0).forEach((r) => r.stop()))

function setup(scripts: Record<string, string> = {}) {
  const dir = tempFolder()
  for (const [name, body] of Object.entries({ python: `@node "${FAKE}" %*`, ...scripts })) writeFileSync(join(dir, `${name}.cmd`), `${body}\r\n`)
  const heard: [number, { type: string; command?: string; body?: unknown }][] = []
  const ended: (string | null)[] = []
  const logged: string[] = []
  const options: StartOptions = { adapter: 'js', root: dir, path: [dir, process.env['PATH']].join(delimiter), jsDebugPath: FAKE }
  const start = async (o: Partial<StartOptions> = {}, ms = 5000) => {
    const result = await startAdapter({ ...options, ...o }, { message: (s, m) => heard.push([s, m as never]), end: (why) => ended.push(why), log: (t) => logged.push(t) }, ms)
    if ('run' in result) runs.push(result.run)
    return result
  }
  return { dir, start, heard, ended, logged }
}
const request = (command: string) => ({ seq: 1, type: 'request', command, arguments: {} })
const alive = (pid: number) => execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8' }).includes(String(pid))

test.each(['js', 'python'] as const)('%s: messages go both ways', async (adapter) => {
  const s = setup()
  const result = await s.start({ adapter })
  if (!('run' in result)) throw new Error(result.missing)
  result.run.send(result.session, request('initialize'))
  await expect.poll(() => s.heard.map(([id, m]) => [id, m.command])).toContainEqual([result.session, 'initialize'])
  result.run.send(999_999, request('initialize'))
  result.run.stop()
  await expect.poll(() => alive(result.run.pid)).toBe(false)
  expect(s.ended).toEqual([])
}, 20_000)

test('js can have more sessions, python cannot', async () => {
  const s = setup()
  const js = await s.start()
  if (!('run' in js)) throw new Error(js.missing)
  const second = await js.run.connect()
  expect(second).not.toBe(js.session)
  js.run.send(second, request('threads'))
  await expect.poll(() => s.heard.filter(([id]) => id === second)).toHaveLength(1)
  const py = await s.start({ adapter: 'python' })
  if (!('run' in py)) throw new Error(py.missing)
  await expect(py.run.connect()).rejects.toThrow('This adapter has one session.')
}, 20_000)

test('what is missing is said', async () => {
  const s = setup({ nodebugpy: '@exit /b 1' })
  expect(await s.start({ jsDebugPath: null })).toEqual({ missing: expect.stringContaining('debug.jsDebugPath') })
  expect(await s.start({ jsDebugPath: join(s.dir, 'gone.js') })).toEqual({ missing: expect.stringContaining('debug.jsDebugPath') })
  expect(await s.start({ path: '' })).toEqual({ missing: 'Install Node.js.' })
  expect(await s.start({ adapter: 'python', path: '' })).toEqual({ missing: 'Install Python.' })
  const bad = join(s.dir, 'nodebugpy.cmd')
  expect(await s.start({ adapter: 'python', python: bad })).toEqual({ missing: `Run: ${bad} -m pip install debugpy` })
  expect(await s.start({ adapter: 'python', python: 'gone-python' })).toEqual({ missing: 'Install Python.' })
}, 20_000)

test('an adapter that exits, talks nonsense or never listens', async () => {
  const s = setup()
  const script = (body: string) => {
    const file = join(s.dir, `${Math.random()}.mjs`)
    writeFileSync(file, body)
    return file
  }
  await expect(s.start({ jsDebugPath: script('process.stderr.write("broken here"); process.exit(1)') })).rejects.toThrow('The debug adapter ended.')
  expect(s.logged.join()).toContain('broken here')
  await expect(s.start({ jsDebugPath: script('console.log("hello"); setInterval(() => {}, 1000)') }, 700)).rejects.toThrow('did not start in time')
  // A python adapter that talks rubbish.
  writeFileSync(join(s.dir, 'rubbish.cmd'), `@if "%~1"=="-c" exit /b 0\r\n@node "${script('console.log("x".repeat(100000)); setInterval(() => {}, 1000)')}"\r\n`)
  const py = await s.start({ adapter: 'python', python: join(s.dir, 'rubbish.cmd') })
  if (!('run' in py)) throw new Error(py.missing)
  await expect.poll(() => s.ended.length, { timeout: 5000 }).toBe(1)
  expect(s.ended[0]).toContain('unreadable')
}, 30_000)

test('an adapter that ends by itself is told', async () => {
  const s = setup()
  const result = await s.start()
  if (!('run' in result)) throw new Error(result.missing)
  execFileSync('taskkill', ['/PID', String(result.run.pid), '/T', '/F'], { stdio: 'pipe' })
  await expect.poll(() => s.ended).toEqual(['The debug adapter ended.'])
}, 20_000)

test('the command of a terminal', () => {
  const dir = tempFolder({ 'bin/python.exe': '' })
  const path = join(dir, 'bin')
  expect(terminalCommand(['python', 'a b.py'], path)).toEqual({ shell: join(path, 'python.exe'), args: ['a b.py'] })
  expect(terminalCommand(['C:\\x\\node.exe'], path)).toEqual({ shell: 'C:\\x\\node.exe', args: [] })
  for (const bad of [[], [5], 'python', null]) expect(() => terminalCommand(bad as never, path)).toThrow()
})

test('a terminal gets the arguments as they are, and variables set or taken away', async () => {
  const dir = tempFolder()
  const script = join(dir, 'say.mjs')
  writeFileSync(script, 'console.log(JSON.stringify([process.argv.slice(2), process.env.ADDED, process.env.GONE ?? null]))')
  process.env['GONE'] = 'still here'
  const ctx = { root: dir, disposers: [] as (() => void)[] }
  const command = terminalCommand(['node', script, 'two words', '"quoted"', 'a&b%PATH%'], process.env['PATH']!)
  const pty = spawnPty(ctx, { ...command, cwd: dir, env: { ADDED: 'yes', GONE: null }, cols: 200, rows: 30 })
  let said = ''
  pty.onData((d) => (said += d))
  await expect.poll(() => said, { timeout: 8000 }).toContain('[["two words","\\"quoted\\"","a&b%PATH%"],"yes",null]')
  delete process.env['GONE']
  ctx.disposers.forEach((d) => d())
}, 15_000)
