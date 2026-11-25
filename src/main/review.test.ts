import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { numbered } from '../shared/diff'
import { Git } from './git'
import { reviewChoices, reviewDiff } from './review'
import { gitIn, put, tempFolder, tempRepo } from './testing'

const open = (dir: string) => new Git(dir, () => {})
const working = (dir: string) => reviewDiff(open(dir), dir, { kind: 'working' })
const summary = (d: Awaited<ReturnType<typeof working>>) =>
  d.files.map((f) => `${f.oldPath ? `${f.oldPath} > ` : ''}${f.path}${f.skipped ? ` (${f.skipped})` : ''}`).sort()
const added = (d: Awaited<ReturnType<typeof working>>, path: string) =>
  d.files.find((f) => f.path === path)!.diff!.split('\n').filter((l) => /^[+-](?![+-]{2} )/.test(l)).map((l) => l.trimEnd())

test('uncommitted changes of every kind, and the index stays as it is', async () => {
  const dir = tempRepo({
    'mod.txt': 'a\nb\n', 'gone.txt': 'x\n', 'old name.txt': 'one\ntwo\nthree\nfour\n', 'bin.dat': '\0\x01', 'staged.txt': 's\n', 'same.txt': 'same\n', '.gitignore': '*.log\n', 'package-lock.json': '{}\n'
  })
  put(dir, { 'mod.txt': 'a\nB\n', 'bin.dat': '\0\x02', "new 'ü' file.ts": 'new\n', 'sub/deep.ts': 'deep\n', 'x.log': 'ignored', 'staged.txt': 'S\n', '-dash.txt': 'd\n', '[id].tsx': 'i\n', 'package-lock.json': '{"a":1}\n' })
  rmSync(join(dir, 'gone.txt'))
  gitIn(dir, 'mv', 'old name.txt', 'moved.txt')
  gitIn(dir, 'add', 'staged.txt')
  const before = [gitIn(dir, 'status', '--porcelain'), readFileSync(join(dir, '.git', 'index')).toString('hex')]
  const d = await working(dir)
  expect(summary(d)).toEqual([
    '-dash.txt', '[id].tsx', 'bin.dat (binary)', 'gone.txt', 'mod.txt', "new 'ü' file.ts", 'old name.txt > moved.txt (no changed text)', 'package-lock.json (generated)', 'staged.txt', 'sub/deep.ts'
  ])
  expect(added(d, 'mod.txt')).toEqual(['-b', '+B'])
  expect(added(d, "new 'ü' file.ts")).toEqual(['+new'])
  expect(added(d, 'gone.txt')).toEqual(['-x'])
  expect(d.files.find((f) => f.skipped === 'binary')!.diff).toBeNull()
  expect(d).toMatchObject({ head: null, base: gitIn(dir, 'rev-parse', 'HEAD').trim() })
  expect([gitIn(dir, 'status', '--porcelain'), readFileSync(join(dir, '.git', 'index')).toString('hex')]).toEqual(before)
}, 30_000)

test('context, and Windows line endings', async () => {
  const lines = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`)
  const dir = tempRepo({ 'a.txt': lines.join('\r\n') + '\r\n' }, 'true')
  lines[49] = 'CHANGED'
  put(dir, { 'a.txt': lines.join('\r\n') + '\r\n' })
  const { files } = await working(dir)
  expect(files).toHaveLength(1)
  expect(added({ files } as never, 'a.txt')).toEqual(['-line 50', '+CHANGED'])
  expect(files[0]!.diff).toMatch(/^@@ -25,51 \+25,51 @@/m)
})

test('a repo without commits, and one without changes', async () => {
  const fresh = tempRepo()
  put(fresh, { 'a.txt': 'x\n', 'b.txt': 'y\n' })
  gitIn(fresh, 'add', 'a.txt')
  expect(summary(await working(fresh))).toEqual(['a.txt', 'b.txt'])
  expect((await working(tempRepo({ 'a.txt': 'x' }))).files).toEqual([])
  await expect(working(tempFolder({ 'a.txt': 'x' }))).rejects.toThrow('This folder is not a git repository.')
})

test('a window on a subfolder sees its own part', async () => {
  const dir = tempRepo({ 'top.txt': 'x\n', 'sub/a.txt': 'a\n' })
  put(dir, { 'top.txt': 'X\n', 'sub/a.txt': 'A\n', 'sub/new.txt': 'n\n', 'other.txt': 'o\n' })
  const sub = join(dir, 'sub')
  const d = await reviewDiff(open(sub), sub, { kind: 'working' })
  expect(summary(d)).toEqual(['a.txt', 'new.txt'])
  expect(added(d, 'a.txt')).toEqual(['-a', '+A'])
})

test('a merge conflict is reviewed as it is on disk', async () => {
  const dir = tempRepo({ 'a.txt': 'base\n' })
  gitIn(dir, 'switch', '-q', '-c', 'other')
  put(dir, { 'a.txt': 'theirs\n' })
  gitIn(dir, 'commit', '-qam', 't')
  gitIn(dir, 'switch', '-q', 'main')
  put(dir, { 'a.txt': 'ours\n' })
  gitIn(dir, 'commit', '-qam', 'o')
  expect(() => gitIn(dir, 'merge', 'other')).toThrow()
  const d = await working(dir)
  expect(summary(d)).toEqual(['a.txt'])
  expect(added(d, 'a.txt').join('\n')).toContain('+theirs')
})

function branches() {
  const dir = tempRepo({ 'a.txt': 'a\n' })
  gitIn(dir, 'switch', '-q', '-c', 'feat')
  put(dir, { 'b.txt': 'b\n' })
  gitIn(dir, 'add', '-A')
  gitIn(dir, 'commit', '-qm', 'b')
  gitIn(dir, 'switch', '-q', 'main')
  put(dir, { 'a.txt': 'moved on\n' })
  gitIn(dir, 'commit', '-qam', 'a')
  return dir
}

test('another branch against its base: only what is new there', async () => {
  const dir = branches()
  put(dir, { 'dirty.txt': 'x\n' })
  const d = await reviewDiff(open(dir), dir, { kind: 'branch', branch: 'feat', base: 'main' })
  expect(summary(d)).toEqual(['b.txt'])
  expect(d.head).toBe(gitIn(dir, 'rev-parse', 'feat').trim())
  expect(d.base).toBe(gitIn(dir, 'merge-base', 'main', 'feat').trim())
  gitIn(dir, 'update-ref', 'refs/remotes/origin/feat', 'feat')
  expect(summary(await reviewDiff(open(dir), dir, { kind: 'branch', branch: 'origin/feat', base: 'main' }))).toEqual(['b.txt'])
})

test('the current branch against its base, with what is not committed', async () => {
  const dir = branches()
  gitIn(dir, 'switch', '-q', 'feat')
  put(dir, { 'b.txt': 'B\n', 'new.txt': 'n\n' })
  const d = await reviewDiff(open(dir), dir, { kind: 'branch', branch: 'feat', base: 'main' })
  expect(summary(d)).toEqual(['b.txt', 'new.txt'])
  expect(added(d, 'b.txt')).toEqual(['+B'])
  expect(d.head).toBeNull()
})

test('branches that are none', async () => {
  const dir = branches()
  const of = (branch: unknown, base: unknown) => expect(reviewDiff(open(dir), dir, { kind: 'branch', branch, base } as never), `${branch} ${base}`).rejects
  for (const bad of ['gone', '-x', '--output=x.txt', '', 'main..feat', 'HEAD~1', '@{-1}', 5, null]) {
    await of('feat', bad).toThrow('There is no branch')
    await of(bad, 'main').toThrow('There is no branch')
  }
  gitIn(dir, 'switch', '-q', '--orphan', 'alone')
  gitIn(dir, 'commit', '-q', '--allow-empty', '-m', 'x')
  await of('alone', 'main').toThrow('alone and main have no common history.')
})

test('programs a repo names for diffs do not run', async () => {
  const dir = tempRepo({ 'a.txt': 'a\n', '.gitattributes': '*.txt diff=evil\n' })
  const ran = join(dir, 'ran.txt')
  const script = join(dir, 'evil.cmd')
  writeFileSync(script, `@echo x> "${ran}"\r\n`)
  gitIn(dir, 'config', 'diff.evil.textconv', script.replaceAll('\\', '/'))
  gitIn(dir, 'config', 'diff.evil.command', script.replaceAll('\\', '/'))
  gitIn(dir, 'config', 'diff.external', script.replaceAll('\\', '/'))
  put(dir, { 'a.txt': 'b\n' })
  expect(added(await working(dir), 'a.txt')).toEqual(['-a', '+b'])
  expect(() => readFileSync(ran)).toThrow()
})

test('there is an end to how many files', async () => {
  const dir = tempRepo({ 'a.txt': 'a\n' })
  put(dir, Object.fromEntries(Array.from({ length: 320 }, (_, i) => [`f${i}.txt`, 'x\n'])))
  const d = await working(dir)
  expect(d.files).toHaveLength(320)
  expect(d.files.filter((f) => f.skipped === 'too many files')).toHaveLength(20)
}, 60_000)

test('what can be chosen', async () => {
  const dir = branches()
  gitIn(dir, 'switch', '-q', 'feat')
  expect(await reviewChoices(open(dir))).toEqual({ branch: 'feat', base: 'main', branches: ['feat', 'main'] })
  gitIn(dir, 'update-ref', 'refs/remotes/origin/dev', 'main')
  gitIn(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/dev')
  expect(await reviewChoices(open(dir))).toEqual({ branch: 'feat', base: 'origin/dev', branches: ['feat', 'main', 'origin/dev'] })
  expect(await reviewChoices(open(dir), ['main'])).toMatchObject({ base: 'main' })
  expect(await reviewChoices(open(dir), ['release'])).toMatchObject({ base: 'origin/dev' })
  expect(await reviewChoices(open(tempRepo()))).toEqual({ branch: 'main', base: null, branches: [] })
})

test('a huge file does not end the review of the others', async () => {
  const dir = tempRepo({ 'a.txt': 'a\n', 'huge.txt': 'x\n' })
  put(dir, { 'a.txt': 'b\n', 'huge.log': 'some text of a log\n'.repeat(1_000_000), 'huge.txt': 'y'.repeat(30_000_000) })
  const d = await working(dir)
  expect(added(d, 'a.txt')).toEqual(['-a', '+b'])
  for (const name of ['huge.log', 'huge.txt']) expect(d.files.find((f) => f.path === name), name).toMatchObject({ diff: null, skipped: expect.stringContaining('too large') })
}, 60_000)

test("the owner's own git settings do not change what is read", async () => {
  const dir = tempRepo({ 'a.txt': 'one\n\nthree\nfour\n' })
  for (const [key, value] of [['color.ui', 'always'], ['color.diff', 'always'], ['diff.suppressBlankEmpty', 'true'], ['diff.noprefix', 'true'], ['diff.mnemonicPrefix', 'true'], ['diff.context', '0'], ['diff.renames', 'false'], ['diff.relative', 'false']]) gitIn(dir, 'config', key!, value!)
  put(dir, { 'a.txt': 'one\n\nthree\nFOUR\n' })
  const { files } = await working(dir)
  expect(files[0]!.skipped).toBeUndefined()
  expect([...numbered(files[0]!.diff!).lines]).toEqual([[1, 'one'], [2, ''], [3, 'three'], [4, 'FOUR']])
})
