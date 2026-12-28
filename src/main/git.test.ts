import { readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { expect, test, vi } from 'vitest'
import { hunksBetween, stageHunk } from '../renderer/scm/hunks'
import { Git, originId } from './git'
import { gitIn, put, tempFolder, tempRepo } from './testing'

// Each starts git many times, which is slow while the other tests run.
vi.setConfig({ testTimeout: 20_000 })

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

const TEN = 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n'
const crlf = (text: string) => text.replaceAll('\n', '\r\n')
const BOM = '﻿'

test('show gives the committed and staged text', async () => {
  const dir = tempRepo({ 'my file.txt': 'old\n' })
  const git = open(dir)
  put(dir, { 'my file.txt': 'new\n' })
  await git.stage(['my file.txt'])
  expect(await git.show('HEAD', 'my file.txt')).toBe('old\n')
  expect(await git.show('INDEX', 'my file.txt')).toBe('new\n')
  expect(await git.show('HEAD', 'nope.txt')).toBe(null)
  expect(await git.show('INDEX', 'nope.txt')).toBe(null)
  expect(await open(tempFolder()).show('HEAD', 'a')).toBe(null)
})

test.each([
  ['LF', 'false', (t: string) => t],
  ['CRLF on disk, LF in git', 'true', crlf],
  ['CRLF in git too', 'false', crlf],
  ['BOM and CRLF in git', 'false', (t: string) => BOM + crlf(t)]
])('staging one of two hunks changes only its line: %s', async (_name, autocrlf, onDisk) => {
  const dir = tempRepo({ 'sub/[x] y.txt': onDisk(TEN) }, autocrlf)
  const edited = TEN.replace('b', 'B').replace('i', 'I')
  put(dir, { 'sub/[x] y.txt': onDisk(edited) })
  for (const [root, rel] of [[dir, 'sub/[x] y.txt'], [join(dir, 'sub'), '[x] y.txt']] as const) {
    const git = open(root)
    const index = (await git.show('INDEX', rel))!
    expect(index).toBe(TEN)
    const staged = stageHunk(index, edited, hunksBetween(index, edited)![1]!)
    await git.writeIndex(rel, index, staged)
    const changed = gitIn(dir, 'diff', '--cached', '--unified=0').split(/\r?\n/).filter((l) => /^[-+][^-+]/.test(l))
    expect(changed.map((l) => l.trim())).toEqual(['-i', '+I'])
    await git.writeIndex(rel, staged, index)
    expect(gitIn(dir, 'diff', '--cached')).toBe('')
  }
})

test('the index is not written over a newer version', async () => {
  const dir = tempRepo({ 'a.txt': 'one\n' })
  const git = open(dir)
  put(dir, { 'a.txt': 'two\n' })
  await git.stage(['a.txt'])
  await expect(git.writeIndex('a.txt', 'one\n', 'three\n')).rejects.toThrow('changed')
  expect(await git.show('INDEX', 'a.txt')).toBe('two\n')
})

test('a file whose staged bytes are not UTF-8 is refused, not mangled', async () => {
  const dir = tempRepo({ seed: '' })
  writeFileSync(join(dir, 'l.txt'), Buffer.from([0x63, 0xe9, 0x0a]))
  const git = open(dir)
  await git.stage(['l.txt'])
  await expect(git.writeIndex('l.txt', (await git.show('INDEX', 'l.txt'))!, 'x\n')).rejects.toThrow('UTF-8')
})

test('an executable keeps its mode', async () => {
  const dir = tempRepo({ 'run.sh': 'a\n' })
  gitIn(dir, 'update-index', '--chmod=+x', 'run.sh')
  const git = open(dir)
  await git.writeIndex('run.sh', 'a\n', 'b\n')
  expect(gitIn(dir, 'ls-files', '-s')).toMatch(/^100755/)
})

test('blame names the commit of each line, and the uncommitted ones', async () => {
  const dir = tempRepo({ 'my file.txt': ['a', 'b', ''].join(String.fromCharCode(10)) })
  put(dir, { 'my file.txt': ['a', 'B', ''].join(String.fromCharCode(10)) })
  const git = open(dir)
  const lines = await git.blame('my file.txt')
  expect(lines.map((l) => [l.line, l.summary === 'init', /^0+$/.test(l.sha)])).toEqual([[1, true, false], [2, false, true]])
  expect(lines[0]!.author).toBe('Test')
  put(dir, { 'untracked.txt': 'x' })
  expect(await git.blame('untracked.txt')).toEqual([])
})

test('the history has the newest commits first, with their whole message', async () => {
  const dir = tempRepo({ 'a.txt': 'one' })
  put(dir, { 'a.txt': 'two' })
  gitIn(dir, 'commit', '-qam', 'second: "quoted"', '-m', 'Why.\n\nMore of it.')
  const git = open(dir)
  const all = await git.history(10)
  expect(all.map((c) => [c.subject, c.body, c.author])).toEqual([['second: "quoted"', 'Why.\n\nMore of it.', 'Test'], ['init', '', 'Test']])
  expect(all[0]!.sha).toMatch(/^[0-9a-f]{40}$/)
  expect(Math.abs(all[0]!.time - Date.now() / 1000)).toBeLessThan(120)
  expect(await git.history(1)).toEqual([all[0]])

  const empty = tempFolder()
  gitIn(empty, 'init', '-q')
  expect(await open(empty).history(10)).toEqual([])
})

test('a pull without an upstream says so too', async () => {
  const bare = tempFolder()
  gitIn(bare, 'init', '--bare', '-b', 'main')
  const dir = tempRepo({ 'a.txt': 'x' })
  gitIn(dir, 'remote', 'add', 'origin', bare)
  expect(await open(dir).pull()).toMatchObject({ ok: false, code: 'noUpstream' })
})

test('a stalled pull can be cancelled, and git work goes on', async () => {
  // Accepts the connection and never answers, like a dead network.
  const server = createServer((socket) => socket.on('error', () => {})).listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  const { port } = server.address() as { port: number }
  const dir = tempRepo({ 'a.txt': 'x' })
  gitIn(dir, 'remote', 'add', 'origin', `git://127.0.0.1:${port}/x`)
  gitIn(dir, 'config', 'branch.main.remote', 'origin')
  gitIn(dir, 'config', 'branch.main.merge', 'refs/heads/main')
  const git = open(dir)
  const pulling = git.pull()
  await new Promise((r) => setTimeout(r, 800))
  put(dir, { 'b.txt': 'y' })
  const staging = git.stage(['b.txt'])
  git.cancel()
  expect(await pulling).toMatchObject({ ok: false })
  await staging
  expect(await files(git)).toEqual(['A. b.txt'])
  server.close()
}, 15_000)

test('a file with mixed line endings is refused, not rewritten', async () => {
  const dir = tempRepo({ 'm.txt': ['a', 'b@', 'c', ''].join(String.fromCharCode(10)).replace('@', String.fromCharCode(13)) })
  const git = open(dir)
  const index = (await git.show('INDEX', 'm.txt'))!
  await expect(git.writeIndex('m.txt', index, index.replace('a', 'A'))).rejects.toThrow('line endings')
})

test('hunk staging never stages converted text', async () => {
  const dir = tempRepo({ 'a.txt': 'x', '.gitattributes': '*.txt diff=up' })
  gitIn(dir, 'config', 'diff.up.textconv', 'echo CONVERTED; cat')
  expect(await open(dir).show('INDEX', 'a.txt')).toBe('x')
})

test('an origin is compared without sign-in details, protocol or case', () => {
  for (const url of [
    'https://github.com/Me/App.git', 'https://user:to@ken@github.com/me/app', 'git@github.com:me/app.git',
    'ssh://git@github.com/me/app/', 'gcrypt::https://u:tok@github.com/me/app.git'
  ]) expect(originId(url)).toBe('github.com/me/app')
  expect(originId('')).toBe(null)
})

test('identity is the top of the repo, or the folder itself', async () => {
  const dir = tempRepo({ 'sub/a.txt': 'x' })
  const top = realpathSync.native(dir)
  expect(await open(join(dir, 'sub')).identity()).toEqual({ root: top, originId: null })
  gitIn(dir, 'remote', 'add', 'origin', 'https://token@github.com/me/app.git')
  expect(await open(dir).identity()).toEqual({ root: top, originId: 'github.com/me/app' })
  const plain = tempFolder()
  expect(await open(plain).identity()).toEqual({ root: realpathSync.native(plain), originId: null })
})

test('start branches off the base, from origin when there is no local one', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const git = open(dir)
  gitIn(dir, 'branch', 'dev')
  gitIn(dir, 'commit', '--allow-empty', '-m', 'on main')
  expect(await git.start('feature/x', 'dev')).toMatchObject({ ok: true })
  expect([gitIn(dir, 'branch', '--show-current').trim(), gitIn(dir, 'log', '-1', '--format=%s').trim()]).toEqual(['feature/x', 'init'])
  const bare = tempFolder()
  gitIn(bare, 'init', '--bare', '-b', 'main')
  gitIn(dir, 'remote', 'add', 'origin', bare)
  gitIn(dir, 'push', 'origin', 'dev')
  gitIn(dir, 'branch', '-D', 'dev')
  expect(await git.start('feature/y', 'dev')).toMatchObject({ ok: true })
  expect(gitIn(dir, 'for-each-ref', '--format=%(upstream)', 'refs/heads/feature/y').trim()).toBe('')
  expect(await git.start('feature/y', 'main')).toMatchObject({ ok: false, code: 'failed' })
  expect(await git.start('--orphan', 'main')).toMatchObject({ ok: false, code: 'failed' })
  expect(await git.start('z', '--detach')).toMatchObject({ ok: false, code: 'failed' })
})

test('a branch is added on origin and here, without unpublished commits, and never moves one that is there', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const git = open(dir)
  const bare = tempFolder()
  gitIn(bare, 'init', '--bare', '-b', 'main')
  gitIn(dir, 'remote', 'add', 'origin', bare)
  await expect(git.addToOrigin('dev', ['main'])).rejects.toThrow('Publish one first')
  gitIn(dir, 'push', 'origin', 'main')
  gitIn(dir, 'commit', '--allow-empty', '-m', 'private')
  expect([await git.isPublished(), await git.isPublished('HEAD~')]).toEqual([false, true])

  expect(await git.addToOrigin('dev', ['gone', 'main'])).toBe('dev was created on GitHub, from main.')
  expect(gitIn(bare, 'log', '--format=%s', 'dev').trim()).toBe('init')
  expect(gitIn(dir, 'for-each-ref', '--format=%(upstream)', 'refs/heads/dev').trim()).toBe('refs/remotes/origin/dev')
  expect(gitIn(dir, 'branch', '--show-current').trim()).toBe('main')
  expect(await git.addToOrigin('dev', ['main'])).toBeNull()

  // Someone else made it, and it was not fetched yet.
  gitIn(bare, 'branch', 'other', 'main')
  gitIn(dir, 'push', 'origin', 'main')
  const before = gitIn(bare, 'rev-parse', 'other')
  expect(await git.addToOrigin('other', ['main'])).toBeNull()
  expect(gitIn(bare, 'rev-parse', 'other')).toBe(before)

  gitIn(dir, 'branch', 'mine')
  expect(await git.addToOrigin('mine', [])).toBe('mine is on GitHub now.')
  gitIn(dir, 'commit', '--allow-empty', '-m', 'more')
  gitIn(dir, 'branch', 'ahead')
  await expect(git.addToOrigin('ahead', [])).rejects.toThrow('ahead has commits that are not on GitHub.')
  await expect(git.addToOrigin('--all', [])).rejects.toThrow('not a valid branch name')
})

test('finish merges and leaves you on the target', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  gitIn(dir, 'switch', '-c', 'feature/x')
  put(dir, { 'a.txt': 'y' })
  gitIn(dir, 'commit', '-am', 'work')
  put(dir, { 'untracked.txt': 'kept' })
  expect(await open(dir).finish('main')).toMatchObject({ ok: true })
  expect(gitIn(dir, 'branch', '--show-current').trim()).toBe('main')
  expect(gitIn(dir, 'log', '-1', '--format=%P').trim().split(' ')).toHaveLength(2)
  expect(gitIn(dir, 'log', '-1', '--format=%s').trim()).toBe("Merge branch 'feature/x' into main")
  expect(gitIn(dir, 'branch', '--list', 'feature/x')).toContain('feature/x')
})

test('finish undoes everything on a conflict', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  gitIn(dir, 'switch', '-c', 'feature/x')
  put(dir, { 'a.txt': 'mine' })
  gitIn(dir, 'commit', '-am', 'mine')
  gitIn(dir, 'switch', 'main')
  put(dir, { 'a.txt': 'theirs' })
  gitIn(dir, 'commit', '-am', 'theirs')
  const main = gitIn(dir, 'rev-parse', 'main')
  gitIn(dir, 'switch', 'feature/x')
  const result = await open(dir).finish('main')
  expect(result).toMatchObject({ ok: false, code: 'failed' })
  expect(result.output).toContain('a.txt')
  expect(gitIn(dir, 'status', '--porcelain', '--branch').trim()).toBe('## feature/x')
  expect(gitIn(dir, 'rev-parse', 'main')).toBe(main)
})

test('finish refuses with uncommitted work, off a branch, into itself or into nothing', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const git = open(dir)
  expect(await git.finish('main')).toMatchObject({ ok: false })
  gitIn(dir, 'switch', '-c', 'feature/x')
  expect(await git.finish('nope')).toMatchObject({ ok: false })
  put(dir, { 'a.txt': 'edit' })
  expect((await git.finish('main')).output).toContain('Commit or stash your changes first')
  expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('edit')
  expect(gitIn(dir, 'branch', '--show-current').trim()).toBe('feature/x')
  gitIn(dir, 'checkout', '--', 'a.txt')
  gitIn(dir, 'switch', '--detach')
  expect((await git.finish('main')).output).toContain('not on a branch')
})

test('a failing post-checkout hook does not strand you on the target', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  gitIn(dir, 'switch', '-c', 'feature/x')
  put(dir, { '.git/hooks/post-checkout': '#!/bin/sh\nexit 1\n' })
  expect(await open(dir).finish('main')).toMatchObject({ ok: false })
  expect(gitIn(dir, 'branch', '--show-current').trim()).toBe('feature/x')
})

test('finds where hooks and included settings are', async () => {
  const dir = realpathSync.native(tempRepo({ 'a.txt': 'a' }))
  const git = open(dir)
  expect(await git.closed()).toEqual([join(dir, '.git', 'hooks')])
  gitIn(dir, 'config', 'core.hooksPath', '.husky/_')
  gitIn(dir, 'config', 'include.path', '../not-yet.gitconfig')
  gitIn(dir, 'config', 'includeIf.onbranch:main.path', '../tools/git.cfg')
  expect((await git.closed()).sort()).toEqual(
    [join(dir, '.husky', '_'), join(dir, 'not-yet.gitconfig'), join(dir, 'tools', 'git.cfg')].sort()
  )
  expect(await open(tempFolder()).closed()).toHaveLength(1)
})

test('a folder that claims to be the work tree of another is its own repo', async () => {
  const trusted = realpathSync.native(tempRepo({ 'a.txt': 'a' }))
  const hostile = realpathSync.native(tempRepo({ 'b.txt': 'b' }))
  gitIn(hostile, 'config', 'core.worktree', trusted)
  expect((await open(hostile).identity()).root).toBe(hostile)
  expect(await open(hostile).topLevel()).toBeNull()
  // Honest ones stay as they are.
  put(trusted, { 'sub/x.txt': '' })
  expect((await open(join(trusted, 'sub')).identity()).root).toBe(trusted)
  expect((await open(join(trusted, 'sub')).topLevel())!.prefix).toBe('sub/')
})

test('where a branch is pushed to', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const git = open(dir)
  expect(await git.upstream()).toBeNull()
  const bare = tempFolder()
  gitIn(bare, 'init', '-q', '--bare')
  gitIn(dir, 'remote', 'add', 'origin', bare)
  gitIn(dir, 'push', '-q', '-u', 'origin', 'main')
  expect(await git.upstream()).toEqual({ remote: 'origin', branch: 'main' })
  gitIn(dir, 'switch', '-q', '-c', 'feature/x')
  expect(await git.upstream()).toBeNull()
  gitIn(dir, 'push', '-q', '-u', 'origin', 'feature/x:other/name')
  expect(await git.upstream()).toEqual({ remote: 'origin', branch: 'other/name' })
  gitIn(dir, 'switch', '-q', '--detach')
  expect(await git.upstream()).toBeNull()
})

test('what is new on a branch', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const git = open(dir)
  gitIn(dir, 'switch', '-q', '-c', 'feat')
  expect(await git.subjects('main')).toEqual([])
  for (const s of ['One', 'Two: "ü" \'x\'']) gitIn(dir, 'commit', '-q', '--allow-empty', '-m', `${s}\n\nbody`)
  expect(await git.subjects('main')).toEqual(['Two: "ü" \'x\'', 'One'])
  // What the remote has counts, not an old branch here.
  gitIn(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD~1')
  expect(await git.subjects('main')).toEqual(['Two: "ü" \'x\''])
  gitIn(dir, 'update-ref', 'refs/remotes/origin/only', 'HEAD~2')
  expect(await git.subjects('only')).toHaveLength(2)
  for (const bad of ['gone', '-x', '--all', '', 'main..feat', 'a b']) await expect(git.subjects(bad), bad).rejects.toThrow()
  for (let i = 0; i < 60; i++) gitIn(dir, 'commit', '-q', '--allow-empty', '-m', `c${i}`)
  expect(await git.subjects('main')).toHaveLength(50)
}, 30_000)
