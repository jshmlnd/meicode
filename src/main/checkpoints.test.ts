import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { Checkpoints } from './checkpoints'
import { Git } from './git'
import { gitIn, put, tempFolder, tempRepo } from './testing'

vi.setConfig({ testTimeout: 60_000 })

const open = (dir: string) => new Checkpoints(dir, new Git(dir, () => {}))

/** Every file's bytes, git's own folder aside. */
function bytes(dir: string): Record<string, string> {
  const found: Record<string, string> = {}
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const abs = join(e.parentPath, e.name)
    if (!e.isFile() || abs.includes(`${dir}\\.git\\`)) continue
    found[abs.slice(dir.length + 1)] = createHash('sha1').update(readFileSync(abs)).digest('hex')
  }
  return found
}

/** Opens a file in another program until the returned function is called. */
async function hold(file: string, share: 'None' | 'Read'): Promise<() => Promise<void>> {
  const script = `$f=[IO.File]::Open('${file}','Open','Read','${share}'); 'ready'; $null=[Console]::ReadLine(); $f.Close()`
  const child = spawn('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true })
  await new Promise((ready) => child.stdout.once('data', ready))
  return () =>
    new Promise((done) => {
      child.once('exit', () => done())
      child.stdin.end('\n')
    })
}

test('restores edits, deletions, new files and folders, byte for byte', async () => {
  const dir = tempRepo({}, 'true')
  put(dir, {
    '.gitattributes': '* text=auto\n',
    '.gitignore': 'ignored/\nforced.env\n',
    'lf.txt': 'one\ntwo\n',
    'crlf.txt': 'one\r\ntwo\r\n',
    'forced.env': 'A=1\n',
    'deep/er/keep.txt': 'k',
    'a b ü.txt': 'spaces'
  })
  writeFileSync(join(dir, 'bin.dat'), Buffer.from([0, 13, 10, 255]))
  gitIn(dir, 'add', '-A')
  gitIn(dir, 'add', '-f', 'forced.env')
  gitIn(dir, 'commit', '-m', 'init')
  put(dir, { 'untracked.txt': 'u\n', 'ignored/s.txt': 'secret', 'staged.txt': 'staged' })
  gitIn(dir, 'add', 'staged.txt')
  put(dir, { 'crlf.txt': 'one\r\ntwo\r\nmine\r\n' })
  const before = bytes(dir)
  const status = gitIn(dir, 'status', '--porcelain')

  const checkpoint = await open(dir).begin()
  put(dir, { 'lf.txt': 'agent', 'crlf.txt': 'agent\n', 'forced.env': 'A=2', 'new/made.txt': 'x', 'a b ü.txt': 'changed', 'staged.txt': 'x' })
  for (const gone of ['untracked.txt', 'bin.dat']) unlinkSync(join(dir, gone))
  rmSync(join(dir, 'deep'), { recursive: true })
  expect((await checkpoint.changes()).map((c) => `${c.status} ${c.path}`).sort()).toEqual([
    'added new/made.txt', 'deleted bin.dat', 'deleted deep/er/keep.txt', 'deleted untracked.txt',
    'modified a b ü.txt', 'modified crlf.txt', 'modified forced.env', 'modified lf.txt', 'modified staged.txt'
  ])
  expect(await checkpoint.restore()).toEqual([])
  expect(bytes(dir)).toEqual(before)
  expect(existsSync(join(dir, 'new'))).toBe(false)
  expect(gitIn(dir, 'status', '--porcelain')).toBe(status)
  expect(await checkpoint.changes()).toEqual([])
})

test('never removes ignored files when .gitignore was changed', async () => {
  const dir = tempRepo({ '.gitignore': 'ignored/\n', 'a.txt': 'a' })
  put(dir, { 'ignored/s.txt': 'secret' })
  const before = bytes(dir)
  const checkpoint = await open(dir).begin()
  put(dir, { '.gitignore': 'made\n', made: 'x', 'a.txt': 'b' })
  expect(await checkpoint.restore()).toEqual([])
  expect(bytes(dir)).toEqual(before)

  const again = await open(dir).begin()
  unlinkSync(join(dir, '.gitignore'))
  expect(await again.restore()).toEqual([])
  expect(bytes(dir)).toEqual(before)
})

test('a file ignored since the last run is neither listed nor removed', async () => {
  const dir = tempRepo({ 'a.txt': 'a' })
  put(dir, { 'local.env': 'secret' })
  await open(dir).begin()
  put(dir, { '.gitignore': 'local.env\n' })
  const checkpoint = await open(dir).begin()
  put(dir, { 'local.env': 'mine', 'a.txt': 'b' })
  expect(await checkpoint.changes()).toEqual([{ path: 'a.txt', status: 'modified' }])
  await checkpoint.restore()
  expect(readFileSync(join(dir, 'local.env'), 'utf8')).toBe('mine')
})

test('works before the first commit', async () => {
  const dir = tempRepo()
  put(dir, { 'a.txt': 'a' })
  const before = bytes(dir)
  const checkpoint = await open(dir).begin()
  put(dir, { 'a.txt': 'b', 'c.txt': 'c' })
  expect(await checkpoint.restore()).toEqual([])
  expect(bytes(dir)).toEqual(before)
})

test('works in a merge conflict, and leaves it as it was', async () => {
  const dir = tempRepo({ 'a.txt': 'base\n' })
  gitIn(dir, 'switch', '-c', 'other')
  put(dir, { 'a.txt': 'theirs\n' })
  gitIn(dir, 'commit', '-am', 'theirs')
  gitIn(dir, 'switch', 'main')
  put(dir, { 'a.txt': 'ours\n' })
  gitIn(dir, 'commit', '-am', 'ours')
  expect(() => gitIn(dir, 'merge', 'other')).toThrow()
  const before = bytes(dir)
  const checkpoint = await open(dir).begin()
  put(dir, { 'a.txt': 'solved\n', 'b.txt': 'b' })
  expect(await checkpoint.restore()).toEqual([])
  expect(bytes(dir)).toEqual(before)
  expect(gitIn(dir, 'status', '--porcelain')).toBe('UU a.txt\n')
})

test('from a subfolder: lists its own files, restores the whole repo', async () => {
  const dir = tempRepo({ 'top.txt': 'top', 'sub/a.txt': 'a' })
  const before = bytes(dir)
  const checkpoint = await open(join(dir, 'sub')).begin()
  put(dir, { 'top.txt': 'x', 'sub/a.txt': 'x' })
  expect(await checkpoint.changes()).toEqual([{ path: 'a.txt', status: 'modified' }])
  expect((await checkpoint.original('a.txt'))!.toString()).toBe('a')
  expect(await checkpoint.restore()).toEqual([])
  expect(bytes(dir)).toEqual(before)
})

test('a commit made during the run stays, and the files go back', async () => {
  const dir = tempRepo({ 'a.txt': 'a' })
  const before = bytes(dir)
  const checkpoint = await open(dir).begin()
  put(dir, { 'a.txt': 'b', 'c.txt': 'c' })
  gitIn(dir, 'add', '-A')
  gitIn(dir, 'commit', '-m', 'agent')
  expect(await checkpoint.restore()).toEqual([])
  expect(bytes(dir)).toEqual(before)
  expect(gitIn(dir, 'log', '--format=%s').split('\n')[0]).toBe('agent')
})

test('names a file that could not be restored, and restores the rest', async () => {
  const dir = tempRepo({ 'a.txt': 'a', 'b.txt': 'b' })
  const checkpoint = await open(dir).begin()
  put(dir, { 'a.txt': 'x', 'b.txt': 'x', 'made.txt': 'x' })
  const release = await hold(join(dir, 'made.txt'), 'Read')
  const left = await checkpoint.restore()
  await release()
  expect(left).toEqual(['made.txt'])
  expect(readFileSync(join(dir, 'a.txt'), 'utf8') + readFileSync(join(dir, 'b.txt'), 'utf8')).toBe('ab')
})

test('a file nobody else may read stops it before anything changes, by name', async () => {
  const dir = tempRepo({ 'a.txt': 'a' })
  const checkpoints = open(dir)
  const checkpoint = await checkpoints.begin()
  put(dir, { 'a.txt': 'x', 'made.txt': 'x' })
  const release = await hold(join(dir, 'made.txt'), 'None')
  await expect(checkpoint.restore()).rejects.toThrow('made.txt')
  await expect(checkpoints.begin()).rejects.toThrow('made.txt')
  await release()
  expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('x')
  expect(await checkpoint.restore()).toEqual([])
})

test('a restore can be undone', async () => {
  const dir = tempRepo({ 'a.txt': 'a' })
  const checkpoints = open(dir)
  const checkpoint = await checkpoints.begin()
  put(dir, { 'a.txt': 'agent', 'made.txt': 'x' })
  const agents = bytes(dir)
  await checkpoint.restore()
  const newest = (await checkpoints.list())[0]!
  expect(newest.id).not.toBe(checkpoint.id)
  expect(Math.abs(newest.time - Date.now())).toBeLessThan(60_000)
  await (await checkpoints.get(newest.id)).restore()
  expect(bytes(dir)).toEqual(agents)
})

test('a checkpoint is found again by another meicode, and a wrong one is not', async () => {
  const dir = tempRepo({ 'a.txt': 'a' })
  const { id } = await open(dir).begin()
  put(dir, { 'a.txt': 'x' })
  await (await open(dir).get(id)).restore()
  expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('a')
  for (const bad of ['git:1', 'git:../../heads/main', 'mem:1', 'x']) {
    await expect(open(dir).get(bad)).rejects.toThrow('This checkpoint is gone.')
  }
})

test('keeps the newest 50, and git still works', async () => {
  const dir = tempRepo({ 'a.txt': 'a' })
  const tree = gitIn(dir, 'rev-parse', 'HEAD^{tree}').trim()
  for (let n = 1; n <= 60; n++) gitIn(dir, 'update-ref', `refs/meicode/checkpoints/${n}`, tree)
  const checkpoints = open(dir)
  // In the same millisecond, too.
  const [a, b] = await Promise.all([checkpoints.begin(), checkpoints.begin()])
  expect(a!.id).not.toBe(b!.id)
  const list = await checkpoints.list()
  expect(list.length).toBe(50)
  expect(list.map((c) => c.id).slice(0, 2).sort()).toEqual([a!.id, b!.id].sort())
  expect(list.at(-1)!.id).toBe('git:13')
  gitIn(dir, 'log', '--all', '--oneline')
  gitIn(dir, 'fsck')
})

test('one file can be reverted', async () => {
  const dir = tempRepo({ 'a.txt': 'a\r\n', 'sub/gone.txt': 'g' })
  const checkpoint = await open(dir).begin()
  put(dir, { 'a.txt': 'x', 'made.txt': 'x' })
  rmSync(join(dir, 'sub'), { recursive: true })
  expect((await checkpoint.original('a.txt'))!.toString()).toBe('a\r\n')
  expect(await checkpoint.original('made.txt')).toBeNull()
  await checkpoint.revert('sub/gone.txt')
  await checkpoint.revert('made.txt')
  expect(await checkpoint.changes()).toEqual([{ path: 'a.txt', status: 'modified' }])
  await checkpoint.revert('a.txt')
  expect(await checkpoint.changes()).toEqual([])
})

test('an empty repo inside the workspace does not stop it', async () => {
  const dir = tempRepo({ 'a.txt': 'a' })
  mkdirSync(join(dir, 'inner'))
  gitIn(join(dir, 'inner'), 'init')
  put(dir, { 'inner/x.txt': 'x' })
  const checkpoint = await open(dir).begin()
  put(dir, { 'a.txt': 'x' })
  expect(await checkpoint.restore()).toEqual([])
  expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('a')
  expect(readFileSync(join(dir, 'inner/x.txt'), 'utf8')).toBe('x')
})

test('a damaged index of ours is built again', async () => {
  const dir = tempRepo({ 'a.txt': 'a' })
  await open(dir).begin()
  writeFileSync(join(dir, '.git', 'meicode-index'), 'nonsense')
  const checkpoint = await open(dir).begin()
  put(dir, { 'a.txt': 'x' })
  expect(await checkpoint.restore()).toEqual([])
})

test('without git: the files the agent touched', async () => {
  const dir = tempFolder({ 'a.txt': 'a', 'b.txt': 'b', 'other.txt': 'o' })
  const before = bytes(dir)
  const checkpoints = open(dir)
  const checkpoint = await checkpoints.begin()
  const change = async (path: string, text: string | null) => {
    await checkpoint.touch(join(dir, path))
    if (text === null) unlinkSync(join(dir, path))
    else put(dir, { [path]: text })
  }
  await change('a.txt', 'x')
  await change('a.txt', 'y')
  await change('b.txt', null)
  await change('new/c.txt', 'c')
  put(dir, { 'other.txt': 'a command did this' })
  const agents = bytes(dir)
  expect(await checkpoint.changes()).toEqual([
    { path: 'a.txt', status: 'modified' }, { path: 'b.txt', status: 'deleted' }, { path: 'new/c.txt', status: 'added' }
  ])
  expect((await checkpoint.original('a.txt'))!.toString()).toBe('a')
  expect(await checkpoint.original('new/c.txt')).toBeNull()
  expect(await (await checkpoints.get(checkpoint.id)).restore()).toEqual([])
  expect(bytes(dir)).toEqual({ ...before, 'other.txt': agents['other.txt'] })
  await (await checkpoints.get((await checkpoints.list())[0]!.id)).restore()
  expect(bytes(dir)).toEqual(agents)
})

test('files that look like a repo run nothing', async () => {
  const dir = tempFolder({
    HEAD: 'ref: refs/heads/main\n',
    config: '[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = .\n\tfsmonitor = "echo x > pwned; false"\n',
    'objects/x': '', 'refs/x': '', 'a.txt': 'a'
  })
  const git = new Git(dir, () => {})
  await git.status().catch(() => {})
  await git.branches().catch(() => {})
  const checkpoint = await open(dir).begin()
  expect(checkpoint.id).toMatch(/^mem:/)
  expect(existsSync(join(dir, 'pwned'))).toBe(false)
})
