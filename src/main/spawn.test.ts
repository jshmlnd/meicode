import { copyFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { defaultShell, execHost, isOnPath, runShell, spawnPty } from './spawn'
import { tempFolder } from './testing'

const cwd = tmpdir()
const node = (js: string, input?: string) => execHost(process.execPath, ['-e', js], { cwd, input })

test('collects output', async () => {
  const r = await execHost('git', ['--version'], { cwd })
  expect(r.code).toBe(0)
  expect(r.stdout).toMatch(/^git version/)
})

test('git may never prompt in a terminal nobody sees', async () => {
  expect((await node('process.stdout.write(process.env.GIT_TERMINAL_PROMPT)')).stdout).toBe('0')
})

test('a failing command resolves with its code', async () => {
  expect(await node('console.error("bad"); process.exit(3)')).toMatchObject({ code: 3, stderr: 'bad\n' })
})

test('a missing program resolves as a failure', async () => {
  const r = await execHost('no-such-program-xyz', [], { cwd })
  expect(r.code).not.toBe(0)
  expect(r.stderr).toContain('ENOENT')
})

test('input reaches stdin, and stdin is closed when there is none', async () => {
  const echo = 'process.stdin.pipe(process.stdout)'
  expect((await node(echo, 'héllo')).stdout).toBe('héllo')
  expect((await node(echo)).stdout).toBe('')
})

test('output larger than the default buffer is kept whole', async () => {
  expect((await node('process.stdout.write("x".repeat(3e6))')).stdout).toHaveLength(3e6)
})

test('a program that quits without reading its input does not crash the app', async () => {
  expect((await node('process.exit(0)', 'x'.repeat(1e6))).code).toBe(0)
})

test('the shell: the setting, else pwsh when installed, else Windows PowerShell', () => {
  expect(defaultShell('bash.exe', () => true)).toBe('bash.exe')
  expect(defaultShell(null, (exe) => exe === 'pwsh.exe')).toBe('pwsh.exe')
  expect(defaultShell(null, () => false)).toBe('powershell.exe')
})

test('looking up programs on PATH', () => {
  expect(isOnPath('cmd.exe')).toBe(true)
  expect(isOnPath('no-such-program-xyz.exe')).toBe(false)
})

test('a terminal runs in the workspace and dies with its window', async () => {
  const ctx = { root: process.cwd(), disposers: [] as (() => void)[] }
  const pty = spawnPty(ctx, { shell: 'cmd.exe', cols: 200, rows: 24 })
  let out = ''
  pty.onData((d) => (out += d))
  const exited = new Promise<void>((r) => pty.onExit(() => r()))
  pty.write('cd' + String.fromCharCode(13))
  await vi.waitFor(() => expect(out).toContain(process.cwd()), 5000)
  ctx.disposers.forEach((d) => d())
  await exited
  // Disposing again, after the process is gone, must not throw.
  ctx.disposers.forEach((d) => d())
})

test('a git.exe planted in the opened folder is never run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meicode-planted-'))
  copyFileSync(join(process.env['SystemRoot']!, 'System32', 'whoami.exe'), join(dir, 'git.exe'))
  // Some shells set this already, which would hide the problem.
  delete process.env['NoDefaultCurrentDirectoryInExePath']
  vi.resetModules()
  const fresh = await import('./spawn')
  expect((await fresh.execHost('git', ['--version'], { cwd: dir })).stdout).toMatch(/^git version/)
})

test('terminals do not inherit that rule: typing a program in its own folder still works', async () => {
  const ctx = { root: process.cwd(), disposers: [] as (() => void)[] }
  const pty = spawnPty(ctx, { shell: 'cmd.exe', cols: 200, rows: 24 })
  let out = ''
  pty.onData((d) => (out += d))
  pty.write('echo W-%NoDefaultCurrentDirectoryInExePath%' + String.fromCharCode(13))
  // Unset, cmd prints the name as typed: once as the echo of typing, once as output.
  await vi.waitFor(() => expect(out.split('W-%NoDefault').length).toBeGreaterThanOrEqual(3), 4000)
  ctx.disposers.forEach((d) => d())
})

const shell = (command: string, ms = 60_000, dir = cwd) => runShell(dir, command, AbortSignal.timeout(ms))

test('a command keeps its lines, quotes and letters', async () => {
  const r = await shell(`Write-Output 'it''s "ü" & <x> %PATH% !a!'\nWrite-Output "second $(1+1)"\nnode -e "console.log('ü')"`)
  expect(r).toEqual({ code: 0, output: 'it\'s "ü" & <x> %PATH% !a!\r\nsecond 2\r\nü\n' })
}, 30_000)

test.each([
  ['cmd /c exit 3', 3], ['Get-Item no-such-file', 1], ['throw "bad"', 1], ['if (', 1], ['exit 4', 4],
  ['cmd /c exit 3; cmd /c exit 0', 0], ['Write-Output fine', 0]
])('the exit code of %j is %i', async (command, code) => {
  expect((await shell(command)).code).toBe(code)
}, 30_000)

test('errors are in the output', async () => {
  expect((await shell('throw "what went wrong"')).output).toContain('what went wrong')
  expect((await shell('node -e "console.error(1234)"')).output).toContain('1234')
}, 30_000)

test('a flood of output is cut in the middle', async () => {
  const { code, output } = await shell(`node -e "console.log('first' + 'x'.repeat(2e7) + 'last')"`)
  expect(code).toBe(0)
  expect(output.length).toBeLessThan(5e6)
  expect(output.startsWith('first')).toBe(true)
  expect(output.trimEnd().endsWith('last')).toBe(true)
}, 60_000)

test('a command that never ends is ended with everything it started', async () => {
  const child = 'setInterval(()=>{},1e3);console.log(process.pid)'
  const { code, output } = await shell(`Write-Output started; powershell -NoProfile -Command "node -e '${child}'"`, 6000)
  expect(code).toBeNull()
  expect(output).toContain('started')
  const pid = Number(/\d+/.exec(output)![0])
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 10_000)
}, 60_000)

test('a program left running in the background does not hold the command up', async () => {
  const started = Date.now()
  const { output } = await shell(`$p = Start-Process -PassThru -NoNewWindow node -ArgumentList '-e','setTimeout(()=>{},20000)'; $p.Id`)
  expect(Date.now() - started).toBeLessThan(15_000)
  process.kill(Number(/\d+/.exec(output)![0]))
}, 60_000)

test('a program in the folder does not run as a command of the same name', async () => {
  const dir = tempFolder({ 'node.bat': '@echo planted' })
  expect((await shell('node -p 1+1', 60_000, dir)).output.trim()).toBe('2')
}, 30_000)

test('a command has no input to wait for', async () => {
  expect((await shell('cmd /c set /p x=ask')).code).not.toBeNull()
}, 30_000)
