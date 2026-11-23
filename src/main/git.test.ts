import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Git } from './git'
import { gitIn, put, tempFolder, tempRepo } from './testing'

const open = (dir: string) => {
  const logged: string[] = []
  return Object.assign(new Git(dir, (text) => logged.push(text)), { logged })
}
const files = async (git: Git) => (await git.status())!.files.map((f) => `${f.index}${f.worktree} ${f.path}`)

test('a folder that is not a repo has no status', async () => {
  expect(await open(tempFolder()).status()).toBe(null)
})

test('stage, unstage and commit in a brand-new repo', async () => {
  const dir = tempRepo()
  const git = open(dir)
  put(dir, { 'a.txt': 'x' })
  await git.stage(['a.txt'])
  expect(await files(git)).toEqual(['A. a.txt'])
  await git.unstage(['a.txt'])
  expect(await files(git)).toEqual(['?? a.txt'])
  await git.stage(['a.txt'])
  expect(await git.commit('first line\n\nbody "quoted"')).toMatchObject({ ok: true })
  expect(await files(git)).toEqual([])
  expect(gitIn(dir, 'log', '-1', '--format=%B').trim()).toBe('first line\n\nbody "quoted"')
})

test('unstaging in a repo with history, including a staged deletion', async () => {
  const dir = tempRepo({ 'a.txt': 'x', 'b.txt': 'y' })
  const git = open(dir)
  put(dir, { 'a.txt': 'changed' })
  rmSync(join(dir, 'b.txt'))
  await git.stage(['a.txt', 'b.txt'])
  expect(await files(git)).toEqual(['M. a.txt', 'D. b.txt'])
  await git.unstage(['a.txt', 'b.txt'])
  expect(await files(git)).toEqual(['.M a.txt', '.D b.txt'])
})

test('a name with glob characters stages only itself', async () => {
  const dir = tempRepo({ 'seed': '' })
  const git = open(dir)
  put(dir, { 'pages/[id].tsx': '1', 'pages/i.tsx': '2', 'pages/d.tsx': '3', '-x.txt': '4', 'ünï code.txt': '5' })
  await git.stage(['pages/[id].tsx', '-x.txt', 'ünï code.txt'])
  expect((await files(git)).filter((f) => f.startsWith('A')).sort()).toEqual(['A. -x.txt', 'A. pages/[id].tsx', 'A. ünï code.txt'])
})

test('thousands of files stage at once', async () => {
  const dir = tempRepo({ 'seed': '' })
  const names = Array.from({ length: 2000 }, (_, i) => `some/quite/long/folder/name/file-${i}.txt`)
  put(dir, Object.fromEntries(names.map((n) => [n, 'x'])))
  const git = open(dir)
  await git.stage(names)
  expect(await files(git)).toHaveLength(2000)
}, 30_000)

test('committing nothing fails with git’s own words', async () => {
  const r = await open(tempRepo({ 'a.txt': 'x' })).commit('empty')
  expect(r).toMatchObject({ ok: false, code: 'failed' })
  expect(r.output).toContain('nothing to commit')
})

test('a bad stage rejects', async () => {
  await expect(open(tempRepo({ 'a.txt': 'x' })).stage(['missing.txt'])).rejects.toThrow('missing.txt')
})

test('create, list and switch branches', async () => {
  const git = open(tempRepo({ 'a.txt': 'x' }))
  expect(await git.checkout('feat/x', true)).toMatchObject({ ok: true })
  expect(await git.branches()).toEqual([{ name: 'feat/x', current: true }, { name: 'main', current: false }])
  expect(await git.checkout('main', false)).toMatchObject({ ok: true })
  expect((await git.status())!.branch).toBe('main')
  expect(await git.checkout('--orphan', true)).toMatchObject({ ok: false })
  expect(await git.checkout('nope', false)).toMatchObject({ ok: false, code: 'failed' })
})

test('push without an upstream says so, publishing sets it, pull brings changes', async () => {
  const bare = tempFolder()
  gitIn(bare, 'init', '--bare', '-b', 'main')
  const dir = tempRepo({ 'a.txt': 'x' })
  gitIn(dir, 'remote', 'add', 'origin', bare)
  const git = open(dir)
  expect(await git.push(false)).toMatchObject({ ok: false, code: 'noUpstream' })
  expect(await git.push(true)).toMatchObject({ ok: true })
  expect((await git.status())!.upstream).toBe('origin/main')

  const other = tempFolder()
  gitIn(other, 'clone', bare, '.')
  gitIn(other, '-c', 'user.name=o', '-c', 'user.email=o@example.com', 'commit', '--allow-empty', '-m', 'theirs')
  gitIn(other, 'push')
  expect(await git.pull()).toMatchObject({ ok: true })
  expect(gitIn(dir, 'log', '-1', '--format=%s').trim()).toBe('theirs')
}, 20_000)

test('publishing without any remote fails, it does not hang', async () => {
  expect(await open(tempRepo({ 'a.txt': 'x' })).push(true)).toMatchObject({ ok: false, code: 'failed' })
}, 10_000)

test('a pull that needs a merge commit does not wait for an editor', async () => {
  const bare = tempFolder()
  gitIn(bare, 'init', '--bare', '-b', 'main')
  const dir = tempRepo({ 'a.txt': 'x' })
  gitIn(dir, 'remote', 'add', 'origin', bare)
  gitIn(dir, 'config', 'pull.rebase', 'false')
  const git = open(dir)
  await git.push(true)
  const other = tempFolder()
  gitIn(other, 'clone', bare, '.')
  put(other, { 'theirs.txt': '1' })
  gitIn(other, 'add', '-A')
  gitIn(other, '-c', 'user.name=o', '-c', 'user.email=o@example.com', 'commit', '-m', 'theirs')
  gitIn(other, 'push')
  put(dir, { 'mine.txt': '2' })
  await git.stage(['mine.txt'])
  await git.commit('mine')
  expect(await git.pull()).toMatchObject({ ok: true })
}, 20_000)

test('stash and pop bring back edited and new files', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const git = open(dir)
  put(dir, { 'a.txt': 'edited', 'new.txt': 'n' })
  expect(await git.stash('push')).toMatchObject({ ok: true })
  expect(await files(git)).toEqual([])
  expect(await git.stash('pop')).toMatchObject({ ok: true })
  expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('edited')
  expect(readFileSync(join(dir, 'new.txt'), 'utf8')).toBe('n')
})

test('opened on a subfolder, paths are relative to it', async () => {
  const dir = tempRepo({ 'app/a.txt': 'x' })
  put(dir, { 'app/a.txt': 'y', 'top.txt': 't' })
  const git = open(join(dir, 'app'))
  expect((await files(git)).sort()).toEqual(['.M a.txt', '?? ../top.txt'])
  await git.stage(['a.txt'])
  expect(await files(git)).toContain('M. a.txt')
})

test('status does not touch the index, or watching it would loop forever', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const git = open(dir)
  put(dir, { 'a.txt': 'x' })
  const before = readFileSync(join(dir, '.git/index'))
  await git.status()
  expect(readFileSync(join(dir, '.git/index')).equals(before)).toBe(true)
})

test('commands that change something run one at a time and are logged', async () => {
  const dir = tempRepo({ 'seed': '' })
  const git = open(dir)
  put(dir, Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`f${i}`, 'x'])))
  await Promise.all(Array.from({ length: 8 }, (_, i) => git.stage([`f${i}`])))
  expect(await files(git)).toHaveLength(8)
  expect(git.logged.join('')).toContain('> git --literal-pathspecs add')
})
