import type { ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { cloneInto, cloneUrl } from './clone'
import { killTree } from './spawn'
import { gitIn, put, tempFolder, tempRepo } from './testing'

test('what can be cloned', () => {
  for (const [typed, url, folder] of [
    ['o/r', 'https://github.com/o/r.git', 'r'], [' o-1/r.x ', 'https://github.com/o-1/r.x.git', 'r.x'],
    ['https://github.com/o/r', 'https://github.com/o/r', 'r'], ['https://github.com/o/r.git', 'https://github.com/o/r.git', 'r'],
    ['https://gitlab.com/a/b/c.git/', 'https://gitlab.com/a/b/c.git/', 'c'], ['https://host:8443/r', 'https://host:8443/r', 'r'],
    ['git@github.com:o/r.git', 'git@github.com:o/r.git', 'r'], ['ssh://git@host:22/o/r.git', 'ssh://git@host:22/o/r.git', 'r']
  ]) expect(cloneUrl(typed!), typed).toEqual({ url, folder })
})

test('what cannot', () => {
  for (const typed of [
    '', ' ', 'r', '-x', '--upload-pack=calc', '-o/r', 'o/-r', 'ext::sh -c calc', 'file:///c:/x', 'C:\\x', 'C:/x', '\\\\server\\share', '//server/share', '../x', './x', 'o/..', 'o/.', 'o/.git',
    'http://github.com/o/r', 'git://github.com/o/r', 'ftp://x/y', 'https://me:pw@github.com/o/r', 'https://me@github.com/o/r', 'ssh://git:pw@host/r', 'https://github.com', 'https://github.com/', 'https://github.com/o/CON',
    'https://github.com/o/nul.git', 'https://github.com/o/a b', 'https://github.com/o/r?x=1', 'https://github.com/o/r#x', 'https://github.com/o/%2e%2e', 'https://github.com/o/..%5cx', 'https://github.com/o/r:x',
    'git@host:-x', 'git@host:', '-git@host:o/r', 'git@-host:o/r', 'ssh://-oProxyCommand=calc/r', 'ssh://host/', 'o/r\nx', 'o/r\0', `https://github.com/o/${'x'.repeat(2000)}`, 'a/b/c'
  ]) expect(cloneUrl(typed), JSON.stringify(typed)).toBeNull()
  expect(cloneUrl(5 as never)).toBeNull()
})

const log = () => {}
test('a repository is cloned', async () => {
  const from = tempRepo({ 'a.txt': 'hello\n', 'sub/b.txt': 'x' })
  const dest = join(tempFolder(), 'r')
  expect(await cloneInto(from, dest, { log, protocols: 'file' })).toMatchObject({ ok: true })
  expect(readFileSync(join(dest, 'a.txt'), 'utf8')).toContain('hello')
  expect(gitIn(dest, 'config', '--local', '--list')).not.toContain('hookspath')
}, 20_000)

test('a folder that is there already is left alone', async () => {
  const from = tempRepo({ 'a.txt': 'x' })
  const parent = tempFolder({ 'r/mine.txt': 'mine', 'file': 'x' })
  for (const name of ['r', 'file', 'R']) {
    expect(await cloneInto(from, join(parent, name), { log, protocols: 'file' })).toMatchObject({ ok: false, output: expect.stringContaining('already exists') })
  }
  expect(readFileSync(join(parent, 'r', 'mine.txt'), 'utf8')).toBe('mine')
})

test('a clone that fails leaves nothing', async () => {
  const parent = tempFolder()
  const bad = async (url: string, protocols: string) => {
    const result = await cloneInto(url, join(parent, 'r'), { log, protocols })
    expect(result.ok, url).toBe(false)
    expect(existsSync(join(parent, 'r')), url).toBe(false)
    return result
  }
  await bad(join(parent, 'nowhere'), 'file')
  // Other ways to fetch are closed.
  await bad(tempRepo({ 'a.txt': 'x' }), 'https:ssh')
  await bad('ext::sh -c "touch x"', 'https:ssh')
  put(parent, { 'plain/a.txt': 'x' })
  await bad(join(parent, 'plain'), 'file')
})

test('no hook runs, and no program of a template', async () => {
  const from = tempRepo({ 'a.txt': 'x' })
  const template = tempFolder({ 'hooks/post-checkout': '#!/bin/sh\necho ran > ran.txt\n' })
  const before = process.env['GIT_TEMPLATE_DIR']
  process.env['GIT_TEMPLATE_DIR'] = template
  const dest = join(tempFolder(), 'r')
  await cloneInto(from, dest, { log, protocols: 'file' })
  if (before === undefined) delete process.env['GIT_TEMPLATE_DIR']
  else process.env['GIT_TEMPLATE_DIR'] = before
  expect(existsSync(join(dest, 'a.txt'))).toBe(true)
  expect(existsSync(join(dest, 'ran.txt'))).toBe(false)
})

test('one that is cancelled leaves nothing', async () => {
  // Takes the connection and never answers.
  const server = createServer((socket) => void socket.on('error', () => {}))
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const { port } = server.address() as { port: number }
  const parent = tempFolder()
  writeFileSync(join(parent, 'other.txt'), 'x')
  const started: ChildProcess[] = []
  const running = cloneInto(`http://127.0.0.1:${port}/r.git`, join(parent, 'r'), { log, protocols: 'http', onStart: (c) => started.push(c) })
  await new Promise((r) => setTimeout(r, 700))
  expect(existsSync(join(parent, 'r'))).toBe(true)
  killTree(started[0]!)
  expect((await running).ok).toBe(false)
  expect(existsSync(join(parent, 'r'))).toBe(false)
  expect(existsSync(join(parent, 'other.txt'))).toBe(true)
  server.close()
}, 20_000)
