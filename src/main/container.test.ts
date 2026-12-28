import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { execCommand, FIND, WRAP, type Inside } from '../shared/container'
import { configFor, findCli, findInside, reopenIn, up, type Runner } from './container'
import { adapterInside } from './debuggers'
import { format } from './formatters'
import { ServerHost } from './lsp'
import { execProgram, runShell, spawnPty, spawnServer } from './spawn'
import { put, tempFolder } from './testing'
import type { WindowContext } from './windows'

vi.mock('./output', () => ({ log: vi.fn() }))

const ok = (workspace = '/workspaces/p'): Runner => async (_f, _a, _c, onStderr) => {
  onStderr('building\n')
  return { code: 0, stdout: `{"outcome":"success","containerId":"c","remoteWorkspaceFolder":"${workspace}"}\n` }
}

test('the config is found in either place, the first one wins, and its name is read', () => {
  expect(configFor(tempFolder({ '.devcontainer/devcontainer.json': '// c\n{"name": "Node app", }' }))).toEqual({ name: 'Node app' })
  expect(configFor(tempFolder({ '.devcontainer.json': '{"name":"Dotfile"}' }))).toEqual({ name: 'Dotfile' })
  expect(configFor(tempFolder({ '.devcontainer/devcontainer.json': '{"name":"A"}', '.devcontainer.json': '{"name":"B"}' }))).toEqual({ name: 'A' })
  const none = tempFolder({ 'a.txt': '' })
  expect(configFor(none)).toBeNull()
  const broken = tempFolder({ '.devcontainer/devcontainer.json': 'not json at all' })
  expect(configFor(broken)).toEqual({ name: basename(broken) })
  const unnamed = tempFolder({ '.devcontainer/devcontainer.json': '{"image":"x"}' })
  expect(configFor(unnamed)).toEqual({ name: basename(unnamed) })
})

test('the CLI is the devcontainer program on the path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dc-bin-'))
  expect(findCli(dir)).toBeNull()
  writeFileSync(join(dir, 'devcontainer.cmd'), '@echo off')
  expect(findCli(dir)).toBeNull()
  put(dir, { 'node_modules/@devcontainers/cli/devcontainer.js': '' })
  expect(findCli(dir)).toBe(join(dir, 'node_modules', '@devcontainers', 'cli', 'devcontainer.js'))
})

test('up asks the CLI, passes its log on, and answers with where the folder is inside', async () => {
  const root = tempFolder({ '.devcontainer/devcontainer.json': '{"name":"N"}' })
  const run = vi.fn(ok())
  const lines: string[] = []
  const inside = await up('devcontainer.cmd', root, (l) => lines.push(l), run)
  expect(run.mock.calls[0]!.slice(0, 3)).toEqual(['devcontainer.cmd', ['up', '--workspace-folder', root], root])
  expect(lines).toEqual(['building'])
  expect(inside).toEqual({ cli: 'devcontainer.cmd', root, workspace: '/workspaces/p', name: 'N' })
})

test('a failed up says why', async () => {
  const root = tempFolder({})
  const stderr = Array.from({ length: 30 }, (_, i) => `line ${i}`)
  const failing: Runner = async (_f, _a, _c, onStderr) => (stderr.forEach((l) => onStderr(l + '\n')), { code: 1, stdout: '' })
  const error = await up('c', root, () => {}, failing).catch((e: Error) => e.message)
  expect(error).toContain('line 29')
  expect(error).toContain('line 10')
  expect(error).not.toContain('line 9\n')
  await expect(up('c', root, () => {}, async () => ({ code: 0, stdout: 'plain text' }))).rejects.toThrow('no result')
  await expect(up('c', root, () => {}, async () => ({ code: 0, stdout: '{"outcome":"error","message":"boom"}' }))).rejects.toThrow('boom')
  // A stray line on stderr does not hide the reason.
  const noisy: Runner = async (_f, _a, _c, onStderr) => (onStderr('Warning: NO_COLOR is ignored\n'), { code: 1, stdout: '{"outcome":"error","message":"boom"}' })
  await expect(up('c', root, () => {}, noisy)).rejects.toThrow('boom\nWarning')
  const docker: Runner = async (_f, _a, _c, onStderr) => (onStderr('Cannot connect to the Docker daemon\n'), { code: 1, stdout: '' })
  await expect(up('c', root, () => {}, docker)).rejects.toThrow('Docker does not seem to be running')
})

function windowFor(root: string | null) {
  const reload = vi.fn()
  const ctx = { root, disposers: [], win: { webContents: { reload }, isDestroyed: () => false } } as unknown as WindowContext
  return { ctx, reload }
}

function folderWithCli(files: Record<string, string> = { '.devcontainer/devcontainer.json': '{"name":"N"}' }) {
  const bin = mkdtempSync(join(tmpdir(), 'dc-bin-'))
  put(bin, { 'devcontainer.cmd': '@echo off', 'node_modules/@devcontainers/cli/devcontainer.js': '' })
  return { root: tempFolder(files), path: bin }
}

test('reopening starts the container, remembers it on the window and reloads', async () => {
  const { root, path } = folderWithCli()
  const { ctx, reload } = windowFor(root)
  await reopenIn(ctx, { path, run: ok() })
  expect(ctx.container).toMatchObject({ root, workspace: '/workspaces/p', name: 'N' })
  expect(reload).toHaveBeenCalledOnce()
})

test('a folder without a config, or a computer without the CLI, is told so and nothing changes', async () => {
  const none = folderWithCli({ 'a.txt': '' })
  const a = windowFor(none.root)
  await expect(reopenIn(a.ctx, { path: none.path, run: ok() })).rejects.toThrow('no devcontainer.json')
  const noCli = folderWithCli()
  const b = windowFor(noCli.root)
  await expect(reopenIn(b.ctx, { path: mkdtempSync(join(tmpdir(), 'dc-empty-')), run: ok() })).rejects.toThrow('npm install -g @devcontainers/cli')
  for (const w of [a, b]) {
    expect(w.ctx.container).toBeUndefined()
    expect(w.reload).not.toHaveBeenCalled()
  }
  await expect(reopenIn(windowFor(null).ctx, { path: none.path, run: ok() })).rejects.toThrow('Open a folder')
})

test('a failed up leaves the window as it was and can be tried again; two at once are refused', async () => {
  const { root, path } = folderWithCli()
  const { ctx, reload } = windowFor(root)
  let release!: () => void
  const slow: Runner = () => new Promise((r) => (release = () => r({ code: 1, stdout: '' })))
  const first = reopenIn(ctx, { path, run: slow }).catch((e: Error) => e)
  await new Promise((r) => setTimeout(r, 10))
  await expect(reopenIn(ctx, { path, run: ok() })).rejects.toThrow('Already starting')
  release()
  expect(await first).toBeInstanceOf(Error)
  expect(ctx.container).toBeUndefined()
  expect(reload).not.toHaveBeenCalled()
  await reopenIn(ctx, { path, run: ok() })
  expect(ctx.container).toBeDefined()
})

// ---- Running things inside: a fake CLI that writes down what it was asked and answers like a container would.

const FAKE = `
const fs = require('fs'), path = require('path')
const a = process.argv.slice(2)
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'))
fs.appendFileSync(path.join(__dirname, 'calls.jsonl'), JSON.stringify(a) + '\\n')
const script = a[a.lastIndexOf('sh') + 2] || ''
if (script.startsWith('for n in')) {
  if (cfg.hangFind) setInterval(() => {}, 1000)
  else if (cfg.find) (console.log(cfg.find), process.exit(0))
  else (cfg.stderr && process.stderr.write(cfg.stderr), process.exit(cfg.code || 127))
}
if (cfg.stderr) process.stderr.write(cfg.stderr)
if (cfg.stdout) { process.stdout.write(cfg.stdout); process.exit(cfg.code || 0) }
if (cfg.hang || cfg.hangFind) setInterval(() => {}, 1000)
else { process.stdin.pipe(process.stdout); process.stdin.on('end', () => process.exit(cfg.code || 0)) }
`

function fakeCli(config: { find?: string | null; code?: number; stderr?: string; stdout?: string; hang?: boolean; hangFind?: boolean } = {}, folder: Record<string, string> = {}) {
  const dir = tempFolder({ 'fake.cjs': FAKE, 'config.json': JSON.stringify(config) })
  const root = tempFolder(folder)
  const inside: Inside = { cli: join(dir, 'fake.cjs'), root, workspace: '/workspaces/p', name: 'p' }
  const calls = (): string[][] => {
    try {
      return readFileSync(join(dir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string[])
    } catch {
      return []
    }
  }
  return { dir, root, inside, calls }
}

test('a program runs inside: the command line is exactly the wrapped one, in the workspace', async () => {
  const f = fakeCli()
  const result = await execProgram('prettier', ['--x', 'a b'], f.root, { input: 'text', inside: f.inside })
  expect(result).toMatchObject({ code: 0, stdout: 'text' })
  expect(f.calls()).toEqual([execCommand(f.inside, 'prettier', ['--x', 'a b'], { cwd: '/workspaces/p' }).args])
})

test('a server inside keeps its standard input and output', async () => {
  const f = fakeCli()
  const child = spawnServer('/usr/bin/tsc', ['--lsp'], f.root, f.inside)
  const out = new Promise<string>((r) => child.stdout!.once('data', (d: Buffer) => r(d.toString())))
  child.stdin!.write('hello')
  expect(await out).toBe('hello')
  child.stdin!.end()
  await new Promise((r) => child.once('exit', r))
  expect(f.calls()[0]!.slice(-3)).toEqual(['/workspaces/p', '/usr/bin/tsc', '--lsp'])
})

test('a command of the agent runs as sh -c, its text one argument', async () => {
  const f = fakeCli({ stdout: 'done\n' })
  const out = await runShell(f.root, 'echo "a b" && ls $HOME', new AbortController().signal, f.inside)
  expect(out).toEqual({ code: 0, output: 'done\n' })
  expect(f.calls()[0]!.slice(-3)).toEqual(['sh', '-c', 'echo "a b" && ls $HOME'])
})

test('a terminal inside starts the program through the CLI, with its working folder and variables', async () => {
  const f = fakeCli({ stdout: 'hi\n' })
  const ctx = { root: f.root, disposers: [] as (() => void)[], container: f.inside }
  const pty = spawnPty(ctx, { shell: 'sh', args: ['-c', 'exec bash'], env: { A: '1', B: null }, cols: 80, rows: 24 })
  await new Promise<void>((r) => pty.onExit(() => r()))
  expect(f.calls()[0]).toEqual(execCommand(f.inside, 'sh', ['-c', 'exec bash'], { cwd: '/workspaces/p', env: { A: '1' } }).args)
})

test('findInside asks the container with the workspace and the names as separate arguments', async () => {
  const f = fakeCli({ find: '/usr/local/bin/ruff' })
  expect(await findInside(f.inside, ['ruff', 'my tool'])).toBe('/usr/local/bin/ruff')
  expect(f.calls()[0]!.slice(-6)).toEqual(['sh', '-c', FIND, '/workspaces/p', 'ruff', 'my tool'])
  const none = fakeCli({ find: null })
  expect(await findInside(none.inside, ['x'])).toBeNull()
})

test('a language server inside is looked up in the container, and "missing" when it is not there', async () => {
  const none = fakeCli({ find: null })
  const a = new ServerHost(none.root, '', { message: () => {}, exit: () => {}, log: () => {} }, none.inside)
  expect(await a.start('css')).toBe('missing')
  const f = fakeCli({ find: '/usr/bin/css-ls' })
  const b = new ServerHost(f.root, '', { message: () => {}, exit: () => {}, log: () => {} }, f.inside)
  expect(await b.start('css')).toBe('running')
  await vi.waitFor(() => expect(f.calls().some((c) => c.includes('/usr/bin/css-ls') && c.includes('--stdio'))).toBe(true))
  await b.stop('css')
})

test('the TypeScript server inside must be version 7 or newer, checked inside', async () => {
  const old = fakeCli({ find: '/usr/bin/tsc', stdout: 'Version 5.4.2\n' })
  const a = new ServerHost(old.root, '', { message: () => {}, exit: () => {}, log: () => {} }, old.inside)
  expect(await a.start('typescript')).toBe('missing')
  const current = fakeCli({ find: '/usr/bin/tsc', stdout: 'Version 7.0.1\n' })
  const b = new ServerHost(current.root, '', { message: () => {}, exit: () => {}, log: () => {} }, current.inside)
  expect(await b.start('typescript')).toBe('running')
  await b.stop('typescript')
})

test('a formatter inside gets the container path of the file; a missing one and a failing one say so', async () => {
  const prettier = { 'node_modules/prettier/package.json': '{}' }
  const f = fakeCli({ find: '/usr/bin/prettier' }, prettier)
  expect(await format(f.root, 'a.ts', 'x\n', '', 5000, f.inside)).toEqual({ text: 'x\n' })
  const call = f.calls().find((c) => c.includes('--stdin-filepath'))!
  expect(call.slice(call.indexOf('--stdin-filepath'))).toEqual(['--stdin-filepath', '/workspaces/p/a.ts'])
  expect(await format(fakeCli({ find: null }, prettier).root, 'a.ts', 'x', '', 5000, fakeCli({ find: null }, prettier).inside)).toEqual({ missing: 'npm install -D prettier' })
  const bad = fakeCli({ find: '/usr/bin/prettier', code: 2, stderr: 'syntax error' }, prettier)
  await expect(format(bad.root, 'a.ts', 'x', '', 5000, bad.inside)).rejects.toThrow('prettier: syntax error')
  const slow = fakeCli({ find: '/usr/bin/prettier', hang: true }, prettier)
  await expect(format(slow.root, 'a.ts', 'x', '', 300, slow.inside)).rejects.toThrow('took too long')
})

// ---- Debugging inside

const wanted = () => true

test('a Python debugger inside: found in the container, debugpy checked there, started through the CLI', async () => {
  const f = fakeCli({ find: '/usr/bin/python3' })
  const child = await adapterInside(f.inside, 'python', null, wanted)
  await vi.waitFor(() => expect(f.calls().length).toBe(3))
  child.stdin.end()
  const calls = f.calls().map((c) => c.slice(c.indexOf('sh') + 3))
  expect(f.calls()[0]!.slice(-2)).toEqual(['python3', 'python'])
  expect(calls).toContainEqual(['/workspaces/p', '/usr/bin/python3', '-c', 'import debugpy.adapter'])
  expect(calls).toContainEqual(['/workspaces/p', '/usr/bin/python3', '-m', 'debugpy.adapter'])
})

test('a Python debugger inside says what is missing in the container', async () => {
  await expect(adapterInside(fakeCli({ find: null }).inside, 'python', null, wanted)).rejects.toThrow('Install Python in the container.')
  await expect(adapterInside(fakeCli({ find: null }).inside, 'python', 'python9', wanted)).rejects.toThrow('no python9 in the container')
  await expect(adapterInside(fakeCli({ find: '/usr/bin/python3', code: 1 }).inside, 'python', null, wanted)).rejects.toThrow('/usr/bin/python3 -m pip install debugpy')
})

test('a debugger inside that nobody waits for any more is not started', async () => {
  const f = fakeCli({ find: '/usr/bin/python3' })
  await expect(adapterInside(f.inside, 'python', '/opt/python', () => false)).rejects.toThrow('Stopped')
  expect(f.calls().map((c) => c.at(-1))).toEqual(['import debugpy.adapter'])
})

test('JavaScript debugging is said not to be available in a container', async () => {
  const f = fakeCli()
  await expect(adapterInside(f.inside, 'js', null, wanted)).rejects.toThrow('JavaScript debugging is not available in a dev container yet.')
  expect(f.calls()).toEqual([])
})

// ---- Fixes after the final review

test('an offline build is not called a stopped Docker, and the real reason is shown', async () => {
  const root = tempFolder({ '.devcontainer/devcontainer.json': '{}' })
  const build: Runner = async (_f, _a, _c, onStderr) => (onStderr('Could not connect to deb.debian.org\nCommand failed: docker build\n'), { code: 1, stdout: '' })
  await expect(up('c', root, () => {}, build)).rejects.toThrow('Command failed: docker build')
})

test('findInside: not found is null, a CLI that fails is an error, one that hangs gives up', async () => {
  expect(await findInside(fakeCli({ find: null }).inside, ['x'])).toBeNull()
  await expect(findInside(fakeCli({ find: null, code: 3, stderr: 'no such container' }).inside, ['x'])).rejects.toThrow('no such container')
  await expect(findInside(fakeCli({ hangFind: true }).inside, ['x'], 300)).rejects.toThrow('did not answer')
})

test('a window that moved to another folder while the container started is left alone', async () => {
  const { root, path } = folderWithCli()
  const { ctx, reload } = windowFor(root)
  const run: Runner = async () => {
    ctx.root = tempFolder()
    return { code: 0, stdout: JSON.stringify({ outcome: 'success', remoteWorkspaceFolder: '/workspaces/x' }) }
  }
  await expect(reopenIn(ctx, { path, run })).rejects.toThrow('changed')
  expect(ctx.container).toBeUndefined()
  expect(reload).not.toHaveBeenCalled()
})

test('the CLI that is still starting the container is ended with the window', async () => {
  const { root, path } = folderWithCli()
  const { ctx } = windowFor(root)
  let during = -1
  const run: Runner = async (_f, _a, _c, _e, onChild) => {
    onChild?.({ pid: 0 } as never)
    during = ctx.disposers.length
    return { code: 1, stdout: '' }
  }
  await reopenIn(ctx, { path, run }).catch(() => {})
  expect(during).toBe(1)
})
