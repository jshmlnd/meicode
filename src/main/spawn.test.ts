import { tmpdir } from 'node:os'
import { expect, test } from 'vitest'
import { execHost } from './spawn'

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
