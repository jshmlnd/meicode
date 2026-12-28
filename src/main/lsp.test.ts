import type { ChildProcess } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import type { ServerId } from '../shared/servers'
import { findProgram, frame, Framer, ServerHost } from './lsp'
import { killTree, spawnServer } from './spawn'
import { put, tempFolder } from './testing'

vi.setConfig({ testTimeout: 30_000 })

const parts = (...chunks: (string | Buffer)[]) => {
  const f = new Framer()
  return chunks.flatMap((c) => f.push(Buffer.from(c as string)))
}

test('a message is put together from pieces', () => {
  const whole = frame({ a: 'ü' })
  expect(whole.toString()).toBe('Content-Length: 10\r\n\r\n{"a":"ü"}')
  for (let i = 1; i < whole.length - 1; i++) {
    expect(parts(whole.subarray(0, i), '', whole.subarray(i, i + 1), whole.subarray(i + 1))).toEqual([{ a: 'ü' }])
  }
  expect(parts(Buffer.concat([whole, frame(1), frame(null)]))).toEqual([{ a: 'ü' }, 1, null])
  expect(parts('Content-Type: x; charset=utf-8\r\ncontent-length: 2\r\n\r\n{}')).toEqual([{}])
  expect((parts(frame('x'.repeat(5e6)))[0] as string).length).toBe(5e6)
})

test.each([
  'Content-Length: -1\r\n\r\n', 'Content-Length: x\r\n\r\n', 'Hello\r\n\r\n', 'Content-Length: 300000000\r\n\r\n',
  'x'.repeat(70_000), 'Content-Length: 1\r\n\r\n{'
])('%# is not a language server', (text) => {
  expect(() => parts(text)).toThrow('Not a language server.')
})

test('programs are found in the repo first, then on the path', () => {
  const [root, a, b] = [tempFolder(), tempFolder({ 'x.cmd': '', 'y.exe': '', 'y.cmd': '' }), tempFolder({ 'x.exe': '' })]
  const path = `.;;relative;${a};${b}`
  const find = (...names: string[]) => findProgram(root, names, path)
  expect(find('x')).toBe(join(a, 'x.cmd'))
  expect(find('y')).toBe(join(a, 'y.exe'))
  expect(find('z')).toBeNull()
  expect(find('z', 'y')).toBe(join(a, 'y.exe'))
  mkdirSync(join(root, 'node_modules', '.bin', 'x.exe'), { recursive: true })
  expect(find('x')).toBe(join(a, 'x.cmd'))
  put(root, { 'venv/Scripts/x.exe': '' })
  expect(find('x')).toBe(join(root, 'venv', 'Scripts', 'x.exe'))
  put(root, { '.venv/Scripts/x.exe': '', 'node_modules/.bin/y.cmd': '' })
  expect(find('x')).toBe(join(root, '.venv', 'Scripts', 'x.exe'))
  expect(find('y')).toBe(join(root, 'node_modules', '.bin', 'y.cmd'))
  expect(findProgram(null, ['y'], path)).toBe(join(a, 'y.exe'))
  put(root, { 'x.exe': '' })
  expect(findProgram(root, ['x'], '.;')).toBe(join(root, '.venv', 'Scripts', 'x.exe'))
})

/** A program that answers `initialize` with its own name, and echoes everything else. */
const ECHO = `
let buf = Buffer.alloc(0)
process.stdin.on('data', (d) => {
  buf = Buffer.concat([buf, d])
  for (;;) {
    const h = buf.indexOf('\\r\\n\\r\\n')
    if (h < 0) return
    const n = Number(/(\\d+)/.exec(buf.subarray(0, h))[1])
    if (buf.length < h + 4 + n) return
    const m = JSON.parse(buf.subarray(h + 4, h + 4 + n))
    buf = buf.subarray(h + 4 + n)
    if (m === 'die') process.exit(7)
    if (m === 'garbage') { console.log('not a frame\\r\\n\\r\\n'); continue }
    if (m === 'stderr') { console.error('it said this'); continue }
    const out = Buffer.from(JSON.stringify({ name: process.argv[2], args: process.argv.slice(3), pid: process.pid, got: m }))
    process.stdout.write('Content-Length: ' + out.length + '\\r\\n\\r\\n')
    process.stdout.write(out)
  }
})
process.stdin.on('end', () => process.exit())
`
function program(dir: string, name: string, version = '7.0.2'): void {
  put(dir, { 'echo.cjs': ECHO })
  put(dir, { [`${name}.cmd`]: `@if "%~1"=="--version" (echo Version ${version}& exit /b 0)\r\n@node "%~dp0echo.cjs" ${name}@%~nx0 %*\r\n` })
}

const hosts: ServerHost[] = []
afterEach(() => hosts.splice(0).forEach((h) => h.dispose()))
function host(root: string, path: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const messages: [ServerId, any][] = []
  const exits: [ServerId, number | null][] = []
  const logged: string[] = []
  const h = new ServerHost(root, `${path};${process.env['PATH']}`, {
    message: (id, m) => messages.push([id, m]),
    exit: (id, code) => exits.push([id, code]),
    log: (text) => logged.push(text)
  })
  hosts.push(h)
  return { h, messages, exits, logged }
}
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

test('a server is started once, with its arguments, and answers', async () => {
  const bin = join(tempFolder(), 'my tools & more')
  program(bin, 'vscode-css-language-server')
  const { h, messages, exits } = host(tempFolder(), bin)
  expect(await Promise.all([h.start('css'), h.start('css')])).toEqual(['running', 'running'])
  h.send('css', { x: 'ü😀' })
  await vi.waitFor(() => expect(messages.length).toBe(1), 10_000)
  expect(messages[0]).toMatchObject(['css', { name: 'vscode-css-language-server@vscode-css-language-server.cmd', args: ['--stdio'], got: { x: 'ü😀' } }])
  h.send('python', 'nobody there')
  await h.stop('css')
  await vi.waitFor(() => expect(alive(messages[0]![1].pid)).toBe(false), 10_000)
  // It was asked to stop, so it did not "exit".
  expect(exits).toEqual([])
  expect(await h.start('css')).toBe('running')
})

test('missing and unneeded ones are not started', async () => {
  const { h } = host(tempFolder(), tempFolder())
  expect(await h.start('python')).toBe('missing')
  expect(await h.start('eslint')).toBe('unneeded')
})

test('HTML, CSS, JSON and ESLint come with the app', async () => {
  const h = new ServerHost(tempFolder({ 'node_modules/eslint/package.json': '{}' }), '', { message: (id, m) => got.set(id, m), exit: (id) => ended.push(id), log: () => {} })
  const [got, ended] = [new Map<ServerId, unknown>(), [] as ServerId[]]
  hosts.push(h)
  const all = ['html', 'css', 'json', 'eslint'] as const
  for (const id of all) {
    expect(await h.start(id)).toBe('running')
    h.send(id, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { processId: null, rootUri: null, capabilities: {}, initializationOptions: { provideFormatter: true } } })
  }
  await vi.waitFor(() => expect([...got.keys()].sort()).toEqual([...all].sort()), 20_000)
  for (const id of all) expect(got.get(id), id).toMatchObject({ id: 1, result: { capabilities: expect.anything() } })
  expect(ended).toEqual([])
})

test('TypeScript must be 7 or newer; a repo with an older one uses the one on the path', async () => {
  const [old, now] = [tempFolder(), tempFolder()]
  program(old, 'tsc', '5.9.3')
  program(now, 'tsc', '7.1.0-beta')
  expect(await host(tempFolder(), old).h.start('typescript')).toBe('missing')

  const root = tempFolder({ 'node_modules/typescript/package.json': '{"version":"5.9.3"}' })
  program(join(root, 'node_modules', '.bin'), 'tsc', '5.9.3')
  const { h, messages } = host(root, now)
  expect(await h.start('typescript')).toBe('running')
  h.send('typescript', 1)
  await vi.waitFor(() => expect(messages.length).toBe(1), 10_000)
  expect(messages[0]![1].args).toEqual(['--lsp', '--stdio'])

  writeFileSync(join(root, 'node_modules/typescript/package.json'), '{"version":"7.0.2"}')
  expect(await host(root, old).h.start('typescript')).toBe('running')
})

test('a server that dies, or is none, is reported', async () => {
  const bin = tempFolder()
  for (const id of ['css', 'html', 'json']) program(bin, `vscode-${id}-language-server`)
  const { h, exits, logged } = host(tempFolder(), bin)
  await Promise.all([h.start('css'), h.start('html'), h.start('json')])
  h.send('json', 'stderr')
  await vi.waitFor(() => expect(logged.join()).toContain('it said this'), 10_000)
  h.send('css', 'die')
  h.send('html', 'garbage')
  await vi.waitFor(() => expect(exits.length).toBe(2), 10_000)
  expect(exits.find(([id]) => id === 'css')).toEqual(['css', 7])
  expect(logged.join()).toContain('Not a language server.')
  expect(await h.start('css')).toBe('running')
})

test('everything ends with the window', async () => {
  const bin = tempFolder()
  program(bin, 'pyright-langserver')
  const { h, messages } = host(tempFolder(), bin)
  await h.start('python')
  h.send('python', 1)
  await vi.waitFor(() => expect(messages.length).toBe(1), 10_000)
  h.dispose()
  await vi.waitFor(() => expect(alive(messages[0]![1].pid)).toBe(false), 10_000)
})

test('a server runs no program planted in the folder', async () => {
  const [bin, root] = [tempFolder(), tempFolder({ 'cmd.exe': 'x', 'node.bat': '@echo planted> "%~dp0planted.txt"', 'node.cmd': '@echo planted> "%~dp0planted.txt"' })]
  program(bin, 'vscode-css-language-server')
  const child: ChildProcess = spawnServer(join(bin, 'vscode-css-language-server.cmd'), ['--stdio'], root)
  const answer = new Promise<string>((r) => child.stdout!.once('data', (d: Buffer) => r(d.toString())))
  child.stdin!.write(frame(1))
  expect(await answer).toContain('Content-Length')
  killTree(child)
})
