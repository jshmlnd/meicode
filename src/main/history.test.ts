import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { History } from './history'
import { realPath } from './paths'
import { Store } from './store'
import { put, tempFolder } from './testing'

const DAY = 86_400_000
function setup(o: { days?: number; bytes?: number } = {}) {
  const base = tempFolder()
  const dir = join(base, 'history')
  const ws = join(base, 'ws')
  mkdirSync(ws)
  const clock = { now: 1_800_000_000_000 }
  const db = join(base, 'db')
  const open = () => new History({ dir, store: new Store(db), now: () => clock.now, ...o })
  const h = open()
  const at = (name: string) => join(ws, name)
  const write = async (name: string, text: string | Buffer, source: 'save' | 'before' | 'auto' = 'save') => {
    put(ws, { [name]: '' })
    writeFileSync(at(name), text)
    return h.keep(at(name), source)
  }
  const contents = () => (existsSync(dir) ? readdirSync(dir).flatMap((d) => readdirSync(join(dir, d))) : [])
  const texts = (name: string) => h.list(at(name)).map((v) => h.read(at(name), v.id).toString())
  const move = (from: string, to: string) => {
    const old = realPath(at(from))
    renameSync(at(from), at(to))
    h.rename(old, at(to))
  }
  return { h, open, dir, ws, at, write, contents, texts, clock, base, db, move }
}

test('versions are kept, newest first, and the same content once', async () => {
  const s = setup()
  expect(await s.write('a.txt', 'A', 'before')).toBe(true)
  s.clock.now += 1000
  expect(await s.write('a.txt', 'B')).toBe(true)
  expect(await s.write('a.txt', 'B')).toBe(false)
  expect(await s.write('a.txt', 'A')).toBe(true)
  expect(await s.write('b.txt', 'A')).toBe(true)
  expect(s.texts('a.txt')).toEqual(['A', 'B', 'A'])
  expect(s.h.list(s.at('a.txt')).map((v) => [v.source, v.size, v.time])).toEqual([['save', 1, s.clock.now], ['save', 1, s.clock.now], ['before', 1, s.clock.now - 1000]])
  expect(s.contents()).toHaveLength(2)
  // Another program sees the same.
  expect(s.open().list(s.at('a.txt'))).toEqual(s.h.list(s.at('a.txt')))
})

test('of the autosaves of five minutes, the last is kept', async () => {
  const s = setup()
  const auto = (text: string) => s.write('a.txt', text, 'auto')
  await s.write('a.txt', 'start', 'before')
  for (const text of ['1', '12', '123']) {
    s.clock.now += 1000
    expect(await auto(text)).toBe(true)
  }
  expect(s.texts('a.txt')).toEqual(['123', 'start'])
  expect(s.h.list(s.at('a.txt'))[0]).toMatchObject({ source: 'auto', size: 3, time: s.clock.now })
  // Saved on purpose, with nothing new to write: that one stays.
  expect(await s.write('a.txt', '123')).toBe(true)
  await auto('1234')
  expect(s.texts('a.txt')).toEqual(['1234', '123', 'start'])
  s.clock.now += 5 * 60_000
  await auto('12345')
  expect(s.texts('a.txt')).toEqual(['12345', '1234', '123', 'start'])
  // Another program wrote in between.
  await s.write('a.txt', 'elsewhere', 'before')
  await auto('123456')
  expect(s.texts('a.txt').slice(0, 3)).toEqual(['123456', 'elsewhere', '12345'])
  await s.h.clean()
  expect(s.contents()).toHaveLength(6)
})

test('exact bytes: empty, binary, line endings and a BOM', async () => {
  const s = setup()
  for (const bytes of [Buffer.alloc(0), Buffer.from([0, 255, 13, 10, 0]), Buffer.from('\ufeffa\r\nb\n')]) {
    await s.write('a.bin', bytes)
    expect(s.h.read(s.at('a.bin'), s.h.list(s.at('a.bin'))[0]!.id).equals(bytes)).toBe(true)
  }
})

test('what has no versions', async () => {
  const s = setup()
  mkdirSync(s.at('folder'))
  for (const name of ['folder', 'gone.txt', 'gone/deep.txt']) expect(await s.h.keep(s.at(name), 'save'), name).toBe(false)
  expect(await s.write('big.txt', Buffer.alloc(10_000_001, 'x'))).toBe(false)
  expect(await s.write('fits.txt', Buffer.alloc(10_000_000, 'x'))).toBe(true)
  expect(s.h.list(s.at('big.txt'))).toEqual([])
})

test('one file, however it is named', async () => {
  const s = setup()
  await s.write('Sub/Name.txt', 'x')
  execFileSync('cmd', ['/c', 'mklink', '/J', s.at('link'), s.at('Sub')], { stdio: 'pipe' })
  for (const name of ['sub/NAME.TXT', 'link/name.txt', 'Sub/../Sub/Name.txt', 'link/../sub/name.txt']) expect(s.h.list(s.at(name)), name).toHaveLength(1)
  expect(await s.h.keep(s.at('link/name.txt'), 'save')).toBe(false)
  rmSync(s.at('Sub/Name.txt'))
  expect(s.h.list(s.at('SUB/name.txt'))).toHaveLength(1)
})

test('no file sees the versions of another', async () => {
  const s = setup()
  const names = ['a', 'a.b', 'a%b', 'a_b', 'axb', 'src/a', 'src2/a', 'src', "it's", 'ü', '[x]'].filter((n) => n !== 'src')
  for (const name of names) await s.write(name, `content of ${name}`)
  for (const name of names) expect(s.texts(name), name).toEqual([`content of ${name}`])
  const id = s.h.list(s.at('a'))[0]!.id
  for (const [name, n] of [['a.b', id], ['a', 999], ['a', -1], ['a', 'x'], ['a', null]] as const) expect(() => s.h.read(s.at(name), n as number), `${name} ${n}`).toThrow('This version is gone.')
})

test('a rename takes the versions along', async () => {
  const s = setup()
  await s.write('a.txt', 'one')
  s.move('a.txt', 'b.txt')
  expect([s.texts('a.txt'), s.texts('b.txt')]).toEqual([[], ['one']])
  s.move('b.txt', 'B.TXT')
  expect(s.texts('b.txt')).toEqual(['one'])

  await s.write('src/x.txt', 'x')
  await s.write('src/deep/y.txt', 'y')
  await s.write('src2/x.txt', 'other')
  s.move('src', 'lib')
  expect([s.texts('lib/x.txt'), s.texts('lib/deep/y.txt'), s.texts('src2/x.txt'), s.texts('src/x.txt')]).toEqual([['x'], ['y'], ['other'], []])

  await s.write('😀 dir/é/x.txt', 'smile')
  s.move('😀 dir', 'plain')
  expect(s.texts('plain/é/x.txt')).toEqual(['smile'])

  for (const [from, to] of [['über.txt', 'Über.txt'], ['dö/x.txt', null]] as const) {
    await s.write(from, from)
    s.move(to ? from : 'dö', to ?? 'DÖ')
    expect(s.texts(to ?? 'DÖ/x.txt'), from).toEqual([from])
  }

  // Onto a name that had a file before: both.
  await s.write('old.txt', 'was here')
  rmSync(s.at('old.txt'))
  await s.write('new.txt', 'came later')
  s.move('new.txt', 'old.txt')
  expect(s.texts('old.txt')).toEqual(['came later', 'was here'])
})

test('files that are gone', async () => {
  const s = setup()
  for (const name of ['here.txt', 'gone.txt', 'sub/gone2.txt', 'per%cent/x.txt', '😀/y.txt']) {
    await s.write(name, name)
    s.clock.now += 1
  }
  for (const name of ['gone.txt', 'sub', 'per%cent/x.txt', '😀']) rmSync(s.at(name), { recursive: true })
  const other = join(s.base, 'wsX')
  put(other, { 'x.txt': 'x' })
  await s.h.keep(join(other, 'x.txt'), 'save')
  rmSync(join(other, 'x.txt'))
  const real = s.h.gone(s.ws).map((g) => g.path.split('\\').slice(-2).join('/'))
  expect(real).toEqual(['😀/y.txt', 'per%cent/x.txt', 'sub/gone2.txt', 'ws/gone.txt'])
  expect(s.h.gone(s.at('sub'))).toHaveLength(1)
  expect(s.h.gone(s.at('😀'))).toHaveLength(1)
})

test('30 days', async () => {
  const s = setup()
  await s.write('a.txt', 'old')
  s.clock.now += 2 * DAY
  await s.write('a.txt', 'newer')
  s.clock.now += 29 * DAY
  await s.write('b.txt', 'b')
  await s.h.clean()
  expect(s.texts('a.txt')).toEqual(['newer'])
  expect(s.contents()).toHaveLength(2)
  // A clock that was set back removes nothing.
  s.clock.now -= 400 * DAY
  await s.h.clean()
  expect(s.texts('a.txt')).toEqual(['newer'])
})

test('too much: the oldest go, shared contents stay', async () => {
  const s = setup({ bytes: 3000 })
  const text = (c: string) => c.repeat(1000)
  await s.write('a.txt', text('a'))
  await s.write('b.txt', text('b'))
  await s.write('c.txt', text('a'))
  await s.write('d.txt', text('d'))
  await s.h.clean()
  expect(s.h.list(s.at('a.txt'))).toHaveLength(1)
  await s.write('e.txt', text('e'))
  await s.h.clean()
  expect(['a', 'b', 'c', 'd', 'e'].map((n) => s.h.list(s.at(`${n}.txt`)).length)).toEqual([0, 0, 1, 1, 1])
  expect(s.texts('c.txt')).toEqual([text('a')])
  expect(s.contents()).toHaveLength(3)
})

test('only what is left over is removed', async () => {
  const s = setup()
  await s.write('a.txt', 'a')
  const [name] = s.contents()
  const orphan = 'f'.repeat(64)
  put(s.dir, { [`ff/${orphan}`]: 'left', [`ff/${orphan}.x.tmp`]: 'half', 'ff/readme.txt': 'mine', 'notes.txt': 'mine', 'zz/x': 'mine' })
  await s.h.clean()
  expect(existsSync(join(s.dir, 'ff', orphan))).toBe(false)
  expect(existsSync(join(s.dir, 'ff', `${orphan}.x.tmp`))).toBe(false)
  for (const kept of ['ff/readme.txt', 'notes.txt', 'zz/x', `${name!.slice(0, 2)}/${name}`]) expect(existsSync(join(s.dir, kept)), kept).toBe(true)
})

test('a content in use does not stop the cleaning', async () => {
  const s = setup()
  const locked = '0'.repeat(64)
  const free = 'e'.repeat(64)
  put(s.dir, { [`00/${locked}`]: 'x', [`ee/${free}`]: 'x' })
  // A folder in its place cannot be removed like a file.
  rmSync(join(s.dir, '00', locked))
  mkdirSync(join(s.dir, '00', locked))
  await s.h.clean()
  expect(existsSync(join(s.dir, 'ee', free))).toBe(false)
})

test('a content that is missing or damaged is said, and kept again by the next save', async () => {
  const s = setup()
  await s.write('a.txt', 'hello')
  const [name] = s.contents()
  const file = join(s.dir, name!.slice(0, 2), name!)
  const { id } = s.h.list(s.at('a.txt'))[0]!
  writeFileSync(file, 'hellX')
  expect(() => s.h.read(s.at('a.txt'), id)).toThrow('This version is damaged.')
  // Saving the same again puts it right, whether it is damaged or missing.
  await s.h.keep(s.at('a.txt'), 'save')
  expect(s.h.read(s.at('a.txt'), id).toString()).toBe('hello')
  rmSync(file)
  expect(() => s.h.read(s.at('a.txt'), id)).toThrow('This version is gone.')
  await s.h.keep(s.at('a.txt'), 'save')
  expect(s.h.read(s.at('a.txt'), id).toString()).toBe('hello')
  expect(s.h.list(s.at('a.txt'))).toHaveLength(1)
  rmSync(file)
  await s.write('b.txt', 'hello')
  expect(s.h.read(s.at('a.txt'), id).toString()).toBe('hello')
})

test('when nothing can be kept it throws, and works again later', async () => {
  const s = setup()
  writeFileSync(s.dir, 'a file in its place')
  await expect(s.write('a.txt', 'x')).rejects.toThrow()
  expect(s.h.list(s.at('a.txt'))).toEqual([])
  rmSync(s.dir)
  expect(await s.write('a.txt', 'x')).toBe(true)
})

test('a file that another program holds open', async () => {
  const s = setup()
  await s.write('a.txt', 'one')
  const fd = openSync(s.at('a.txt'), 'r+')
  writeFileSync(s.at('a.txt'), 'two')
  expect(await s.h.keep(s.at('a.txt'), 'save')).toBe(true)
  closeSync(fd)
  expect(s.texts('a.txt')).toEqual(['two', 'one'])
})

test('forget one file, or all', async () => {
  const s = setup()
  await s.write('a.txt', 'a')
  await s.write('b.txt', 'b')
  await s.write('c.txt', 'a')
  await s.h.forget(s.at('A.txt'))
  expect([s.texts('a.txt'), s.texts('b.txt'), s.texts('c.txt')]).toEqual([[], ['b'], ['a']])
  expect(s.contents()).toHaveLength(2)
  await s.h.forget(s.at('b.txt'))
  // What was deleted on purpose is gone at once.
  expect(s.contents()).toHaveLength(1)
  await s.h.clear()
  expect([s.texts('c.txt'), s.contents()]).toEqual([[], []])
  expect(await s.write('a.txt', 'a')).toBe(true)
})

test('two programs at once', async () => {
  const s = setup({ bytes: 20_000 })
  const other = s.open()
  for (let i = 0; i < 30; i++) {
    writeFileSync(s.at('x.txt'), String(i % 7).repeat(4000))
    writeFileSync(s.at('y.txt'), String((i + 3) % 7).repeat(4000))
    await Promise.all([s.h.keep(s.at('x.txt'), 'save'), other.keep(s.at('y.txt'), 'save')])
    await (i % 2 ? s.h : other).clean()
    for (const name of ['x.txt', 'y.txt']) for (const v of s.h.list(s.at(name))) expect(s.h.read(s.at(name), v.id)).toHaveLength(4000)
  }
}, 30_000)

test('many versions are listed fast, and there is an end to the list', async () => {
  const s = setup()
  const store = new Store(s.db)
  const real = s.h
  await s.write('a.txt', 'x')
  store.transaction(() => {
    for (let i = 0; i < 20_000; i++) store.rows('INSERT INTO history (path, time, hash, size, source) SELECT path, time, hash, size, source FROM history WHERE id = 1')
  })
  expect(real.list(s.at('a.txt'))).toHaveLength(500)
  const plan = store.rows<{ detail: string }>('EXPLAIN QUERY PLAN SELECT id FROM history WHERE path = ? ORDER BY id DESC LIMIT 500', 'x')
  expect(plan.map((p) => p.detail).join()).toBe('SEARCH history USING COVERING INDEX history_path (path=?)')
})

test('much at once is cleaned up by itself', async () => {
  const s = setup({ bytes: 5000 })
  for (let i = 0; i < 205; i++) await s.write('a.txt', `${i} `.repeat(100))
  await expect.poll(() => s.contents().reduce((sum, n) => sum + statSync(join(s.dir, n.slice(0, 2), n)).size, 0), { timeout: 5000 }).toBeLessThanOrEqual(5000 + 5 * 400)
  expect(readFileSync(s.at('a.txt'), 'utf8')).toContain('204')
}, 20_000)

test('a restore keeps the present file first, or changes nothing', async () => {
  const s = setup()
  await s.write('a.txt', 'v1')
  const { id } = s.h.list(s.at('a.txt'))[0]!
  writeFileSync(s.at('a.txt'), 'external, precious')
  await s.h.restore(s.at('a.txt'), id)
  expect(readFileSync(s.at('a.txt'), 'utf8')).toBe('v1')
  expect(s.texts('a.txt')).toEqual(['external, precious', 'v1'])

  // Too large to be kept.
  writeFileSync(s.at('a.txt'), Buffer.alloc(10_000_001, 'x'))
  await expect(s.h.restore(s.at('a.txt'), id)).rejects.toThrow('The file is larger than 10 MB now, so it could not be kept first. Nothing was changed.')
  expect(statSync(s.at('a.txt')).size).toBe(10_000_001)

  // The history cannot be written.
  writeFileSync(s.at('a.txt'), 'precious again')
  const folder = createHash('sha256').update('precious again').digest('hex').slice(0, 2)
  writeFileSync(join(s.dir, folder), 'in its place')
  await expect(s.h.restore(s.at('a.txt'), id)).rejects.toThrow('The file as it is now could not be kept, so nothing was changed.')
  expect(readFileSync(s.at('a.txt'), 'utf8')).toBe('precious again')
  rmSync(join(s.dir, folder))

  // The newest version is what is on disk, but its content is damaged.
  await s.write('a.txt', 'last good copy')
  const good = createHash('sha256').update('last good copy').digest('hex')
  writeFileSync(join(s.dir, good.slice(0, 2), good), 'LAST GOOD COPY')
  await s.h.restore(s.at('a.txt'), id)
  expect(readFileSync(s.at('a.txt'), 'utf8')).toBe('v1')
  expect(s.texts('a.txt')[0]).toBe('last good copy')
})

test('a restore makes missing folders, and leaves a folder in its place', async () => {
  const s = setup()
  await s.write('sub/a.txt', 'x')
  const { id } = s.h.list(s.at('sub/a.txt'))[0]!
  rmSync(s.at('sub'), { recursive: true })
  await s.h.restore(s.at('sub/a.txt'), id)
  expect(readFileSync(s.at('sub/a.txt'), 'utf8')).toBe('x')
  rmSync(s.at('sub/a.txt'))
  mkdirSync(s.at('sub/a.txt'))
  await expect(s.h.restore(s.at('sub/a.txt'), id)).rejects.toThrow('a.txt is a folder now.')
})

test('cleaning up much does not hold others up', async () => {
  const s = setup()
  const store = new Store(s.db)
  const hashes = Array.from({ length: 3000 }, (_, i) => createHash('sha256').update(String(i)).digest('hex'))
  for (const hash of hashes) put(s.dir, { [`${hash.slice(0, 2)}/${hash}`]: 'x' })
  store.transaction(() => {
    for (const hash of hashes) store.rows('INSERT INTO history (path, time, hash, size, source) VALUES (?, ?, ?, 1, ?)', 'x', 1, hash, 'save')
  })
  const other = s.open()
  let turns = 0
  let longest = 0
  let last = performance.now()
  const timer = setInterval(() => {
    longest = Math.max(longest, performance.now() - last)
    last = performance.now()
    turns++
  }, 1)
  const clearing = s.h.clear()
  writeFileSync(s.at('meanwhile.txt'), 'kept meanwhile')
  expect(await other.keep(s.at('meanwhile.txt'), 'save')).toBe(true)
  await clearing
  clearInterval(timer)
  expect(turns).toBeGreaterThan(5)
  expect(s.contents()).toHaveLength(1)
  expect(s.texts('meanwhile.txt')).toEqual(['kept meanwhile'])
}, 30_000)

test('a database that another program holds is not waited for long', async () => {
  const s = setup()
  await s.write('a.txt', 'one')
  const blocker = new DatabaseSync(s.db)
  blocker.exec('BEGIN IMMEDIATE')
  writeFileSync(s.at('a.txt'), 'two')
  const start = performance.now()
  await expect(s.h.keep(s.at('a.txt'), 'save')).rejects.toThrow('locked')
  expect(performance.now() - start).toBeLessThan(1200)
  blocker.exec('ROLLBACK')
  expect(await s.h.keep(s.at('a.txt'), 'save')).toBe(true)
})
