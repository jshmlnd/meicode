import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Store } from './store'
import { tempFolder } from './testing'

const file = () => join(tempFolder(), 'meicode.db')

test('items survive reopening, oldest first', () => {
  const f = file()
  let s = new Store(f)
  const repo = s.repoId('E:\\code\\app', null)
  const a = s.add('todo', repo, 'first')
  const b = s.add('note', null, 'Ideas')
  s.setDone(a, true)
  s.close()
  s = new Store(f)
  expect(s.list()).toEqual({
    repos: [{ id: repo, name: 'app', path: 'E:\\code\\app', hidden: false }],
    items: [
      { id: a, kind: 'todo', repoId: repo, text: 'first', done: true },
      { id: b, kind: 'note', repoId: null, text: 'Ideas', done: false }
    ]
  })
})

test('a file from before there was a history keeps what is in it', () => {
  const f = file()
  let s = new Store(f)
  const repo = s.repoId('E:\\code\\app', null)
  s.add('todo', repo, 'first')
  s.allow(repo, 'npm test')
  s.rows('DROP TABLE history')
  s.close()
  s = new Store(f)
  expect(s.list().items.map((i) => i.text)).toEqual(['first'])
  expect(s.isAllowed(repo, 'npm test')).toBe(true)
  expect(s.rows('SELECT * FROM history')).toEqual([])
  s.close()
})

test('an item can be renamed, moved and removed', () => {
  const s = new Store(file())
  const repo = s.repoId('E:\\a', null)
  const id = s.add('todo', null, 'x')
  s.setText(id, '  y ')
  s.move(id, repo)
  expect(s.list().items).toEqual([{ id, kind: 'todo', repoId: repo, text: 'y', done: false }])
  expect(() => s.setText(id, '  ')).toThrow()
  expect(() => s.move(id, 999)).toThrow()
  s.remove(id)
  expect(s.list().items).toEqual([])
})

test('clearing done items touches only that section, and never notes', () => {
  const s = new Store(file())
  const repo = s.repoId('E:\\a', null)
  const gone = s.add('todo', null, 'done here')
  const open = s.add('todo', null, 'open here')
  const other = s.add('todo', repo, 'done there')
  const note = s.add('note', null, 'n')
  for (const id of [gone, other, note]) s.setDone(id, true)
  s.clearDone(null)
  expect(s.list().items.map((i) => i.id)).toEqual([open, other, note])
})

test('a note refuses to overwrite a newer version, unless told to', () => {
  const s = new Store(file())
  const id = s.add('note', null, 'n')
  const { stamp, text } = s.readNote(id)
  expect(text).toBe('')
  const second = s.writeNote(id, 'mine', stamp)
  expect(second).toEqual({ stamp: s.readNote(id).stamp })
  expect(s.writeNote(id, 'stale', stamp)).toEqual({ conflict: true })
  expect(s.readNote(id).text).toBe('mine')
  s.writeNote(id, 'forced')
  expect(s.readNote(id).text).toBe('forced')
})

test('a deleted note cannot be read or written, and its id is never given out again', () => {
  const s = new Store(file())
  const id = s.add('note', null, 'n')
  s.remove(id)
  expect(() => s.readNote(id)).toThrow('This note was deleted.')
  expect(() => s.writeNote(id, 'x')).toThrow('This note was deleted.')
  expect(s.add('note', null, 'next')).not.toBe(id)
})

test('a repo is its path, ignoring case', () => {
  const s = new Store(file())
  expect(s.repoId('e:\\CODE\\App', null)).toBe(s.repoId('E:\\code\\app', null))
})

test('a re-cloned repo keeps its items, under its new folder', () => {
  const s = new Store(file())
  const [before, after] = [tempFolder(), tempFolder()]
  const id = s.repoId(before, 'github.com/me/app')
  rmSync(before, { recursive: true })
  expect(s.repoId(after, 'github.com/me/app')).toBe(id)
  expect(s.repoPath(id)).toBe(after)
})

test('two clones that both exist are two repos; repos without an origin are never matched', () => {
  const s = new Store(file())
  expect(s.repoId(tempFolder(), 'o')).not.toBe(s.repoId(tempFolder(), 'o'))
  expect(s.repoId('Z:\\gone1', null)).not.toBe(s.repoId('Z:\\gone2', null))
})

test('an origin added later is remembered', () => {
  const s = new Store(file())
  const [before, after] = [tempFolder(), tempFolder()]
  const id = s.repoId(before, null)
  s.repoId(before, 'o')
  rmSync(before, { recursive: true })
  expect(s.repoId(after, 'o')).toBe(id)
})

test('a damaged file is reported and left alone', () => {
  const f = file()
  writeFileSync(f, 'not a database '.repeat(100))
  const before = readFileSync(f)
  expect(() => new Store(f)).toThrow('file is not a database')
  expect(readFileSync(f)).toEqual(before)
})

test('a file with one bad page is reported and left alone', () => {
  const f = file()
  const s = new Store(f)
  // One write to the disk instead of 200.
  s.transaction(() => {
    for (let i = 0; i < 200; i++) s.add('todo', null, `item ${i} ${'x'.repeat(100)}`)
  })
  s.close()
  const bytes = readFileSync(f)
  bytes.fill(0xff, bytes.length - 4096, bytes.length - 4000)
  writeFileSync(f, bytes)
  expect(() => new Store(f)).toThrow('meicode.db is damaged')
  expect(readFileSync(f)).toEqual(bytes)
})

test('a step is approved per repo and exact command', () => {
  const f = file()
  const s = new Store(f)
  const [a, b] = [s.repoId('E:\\a', null), s.repoId('E:\\b', null)]
  expect(s.unapproved(a, ['npm test', 'npm run lint'])).toEqual(['npm test', 'npm run lint'])
  s.approve(a, ['npm test'])
  s.approve(a, ['npm test'])
  expect(s.unapproved(a, ['npm test', 'npm test ', 'NPM test'])).toEqual(['npm test ', 'NPM test'])
  expect(s.unapproved(b, ['npm test'])).toEqual(['npm test'])
  s.close()
  expect(new Store(f).unapproved(a, ['npm test'])).toEqual([])
})

test('a folder that takes over an old entry does not take over its approvals', () => {
  const s = new Store(file())
  const [before, after] = [tempFolder(), tempFolder()]
  const id = s.repoId(before, 'o')
  s.approve(id, ['npm test'])
  rmSync(before, { recursive: true })
  expect(s.repoId(after, 'o')).toBe(id)
  expect(s.unapproved(id, ['npm test'])).toEqual(['npm test'])
})

test('another repo at the same path does not keep the approvals', () => {
  const s = new Store(file())
  const id = s.repoId('E:\\a', 'mine')
  s.approve(id, ['npm test'])
  expect(s.unapproved(s.repoId('E:\\a', 'mine'), ['npm test'])).toEqual([])
  expect(s.unapproved(s.repoId('E:\\a', 'theirs'), ['npm test'])).toEqual(['npm test'])
  s.approve(id, ['npm test'])
  expect(s.unapproved(s.repoId('E:\\a', null), ['npm test'])).toEqual(['npm test'])
})

test('a key is kept as bytes until it is removed', () => {
  const f = file()
  const s = new Store(f)
  expect(s.key('openai')).toBeNull()
  s.setKey('openai', new Uint8Array([0, 255, 1]))
  s.setKey('openai', new Uint8Array([0, 254]))
  s.close()
  const again = new Store(f)
  expect(again.key('openai')).toEqual(new Uint8Array([0, 254]))
  again.setKey('openai', null)
  expect(again.key('openai')).toBeNull()
})

test('a command is allowed per repo and exact text', () => {
  const s = new Store(file())
  const [a, b] = [s.repoId('E:\a', null), s.repoId('E:\b', null)]
  s.allow(a, 'npm test')
  s.allow(a, 'npm test')
  expect(s.allowed(a)).toEqual(['npm test'])
  expect([s.isAllowed(a, 'npm test'), s.isAllowed(a, 'npm test '), s.isAllowed(b, 'npm test')]).toEqual([true, false, false])
  // The two lists are apart: approving a workflow step allows the agent nothing.
  s.approve(a, ['npm run lint'])
  expect(s.isAllowed(a, 'npm run lint')).toBe(false)
  s.forget(a, 'npm test')
  expect(s.allowed(a)).toEqual([])
})

test('another repo, or a moved one, does not keep the allowed commands', () => {
  const s = new Store(file())
  const id = s.repoId('E:\a', 'mine')
  s.allow(id, 'npm test')
  s.repoId('E:\a', 'mine')
  expect(s.allowed(id)).toEqual(['npm test'])
  s.repoId('E:\a', 'theirs')
  expect(s.allowed(id)).toEqual([])
  const [before, after] = [tempFolder(), tempFolder()]
  const moved = s.repoId(before, 'o')
  s.allow(moved, 'npm test')
  rmSync(before, { recursive: true })
  expect(s.repoId(after, 'o')).toBe(moved)
  expect(s.allowed(moved)).toEqual([])
})

test('always-on is unknown until it is set', () => {
  const s = new Store(file())
  expect(s.alwaysOn('bundled:x')).toBeNull()
  s.setAlwaysOn('bundled:x', false)
  expect(s.alwaysOn('bundled:x')).toBe(false)
  s.setAlwaysOn('bundled:x', true)
  expect(s.alwaysOn('bundled:x')).toBe(true)
})

test('trust is unknown until it is given or refused, and does not move', () => {
  const s = new Store(file())
  const id = s.repoId('E:\\a', 'mine')
  expect(s.trusted(id)).toBeNull()
  s.setTrusted(id, false)
  expect(s.trusted(id)).toBe(false)
  s.setTrusted(id, true)
  expect(s.trusted(s.repoId('E:\\a', 'mine'))).toBe(true)
  expect(s.trusted(s.repoId('E:\\a', 'theirs'))).toBeNull()
  const [before, after] = [tempFolder(), tempFolder()]
  const moved = s.repoId(before, 'o')
  s.setTrusted(moved, true)
  rmSync(before, { recursive: true })
  expect(s.trusted(s.repoId(after, 'o'))).toBeNull()
})

test('a transaction is all or nothing', () => {
  const f = file()
  const s = new Store(f)
  expect(s.transaction(() => s.add('todo', null, 'kept'))).toBeGreaterThan(0)
  expect(() =>
    s.transaction(() => {
      s.add('todo', null, 'not kept')
      throw new Error('stop')
    })
  ).toThrow('stop')
  expect(s.list().items.map((i) => i.text)).toEqual(['kept'])
  s.transaction(() => s.add('todo', null, 'works again'))
  expect(new Store(f).list().items).toHaveLength(2)
})

test('hiding a repo keeps all it has', () => {
  const s = new Store(file())
  const repo = s.repoId('E:\\code\\app', null)
  s.add('todo', repo, 'first')
  s.setHidden(repo, true)
  s.setHidden(repo, true)
  expect(s.list()).toMatchObject({ repos: [{ hidden: true }], items: [{ text: 'first' }] })
  s.setHidden(repo, false)
  expect(s.list().repos[0]!.hidden).toBe(false)
  s.close()
})
