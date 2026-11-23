import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { createDir, createFile, readDir, readFile, rename, writeFile } from './fs'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'meicode-fs-'))
})
const put = (name: string, data: string | Buffer) => {
  writeFileSync(join(dir, name), data)
  return join(dir, name)
}

test('reads CRLF and BOM', async () => {
  const p = put('a', Buffer.from('\uFEFFa\r\nb\r\n'))
  expect(await readFile(p)).toMatchObject({ kind: 'text', text: 'a\nb\n', eol: '\r\n', bom: true })
})

test('writes CRLF and BOM back byte-exact', async () => {
  const p = join(dir, 'b')
  await writeFile(p, 'a\nc\n', '\r\n', true)
  expect([...readFileSync(p)]).toEqual([0xef, 0xbb, 0xbf, 0x61, 0x0d, 0x0a, 0x63, 0x0d, 0x0a])
})

test('LF file without BOM round-trips byte-identical', async () => {
  const p = put('c', 'x\ny\n\nlast')
  const c = await readFile(p)
  if (c.kind !== 'text') throw new Error('expected text')
  await writeFile(p, c.text, c.eol, c.bom)
  expect(readFileSync(p, 'utf8')).toBe('x\ny\n\nlast')
})

test('NUL in the first 8 KB is binary', async () => {
  expect(await readFile(put('d', Buffer.from([65, 0, 66])))).toEqual({ kind: 'binary' })
})

test('text that is not valid UTF-8 is not opened, so saving cannot corrupt it', async () => {
  expect(await readFile(put('latin1', Buffer.from([0x63, 0x61, 0x66, 0xe9])))).toEqual({ kind: 'binary' })
})

test('over 50 MB is too large', async () => {
  const p = put('e', '')
  truncateSync(p, 50 * 1024 * 1024 + 1)
  expect(await readFile(p)).toEqual({ kind: 'tooLarge', size: 50 * 1024 * 1024 + 1 })
})

test('empty file uses the platform line ending', async () => {
  expect(await readFile(put('f', ''))).toMatchObject({
    text: '',
    eol: process.platform === 'win32' ? '\r\n' : '\n',
    bom: false
  })
})

test('readDir gives workspace-relative entries', async () => {
  put('a b.txt', '')
  mkdirSync(join(dir, 'sub'))
  put('sub/x.ts', '')
  expect(await readDir(dir, '')).toEqual([
    { name: 'a b.txt', path: 'a b.txt', isDir: false },
    { name: 'sub', path: 'sub', isDir: true }
  ])
  expect(await readDir(join(dir, 'sub'), 'sub')).toEqual([{ name: 'x.ts', path: 'sub/x.ts', isDir: false }])
})

test('creating never overwrites', async () => {
  const p = put('keep', 'data')
  await expect(createFile(p)).rejects.toThrow()
  expect(readFileSync(p, 'utf8')).toBe('data')
  await createFile(join(dir, 'new/nested.ts'))
  expect(existsSync(join(dir, 'new/nested.ts'))).toBe(true)
  await expect(createDir(join(dir, 'new'))).rejects.toThrow()
})

test('renaming never overwrites, but a case-only rename works', async () => {
  const a = put('a.txt', 'A')
  const b = put('b.txt', 'B')
  await expect(rename(a, b)).rejects.toThrow('already exists')
  expect(readFileSync(b, 'utf8')).toBe('B')
  await rename(a, join(dir, 'A.TXT'))
  expect((await readDir(dir, '')).map((e) => e.name).sort()).toEqual(['A.TXT', 'b.txt'])
})

test('a file changed since it was read is not overwritten unless forced', async () => {
  const p = put('w', 'mine')
  const first = await readFile(p)
  if (first.kind !== 'text') throw new Error('expected text')
  utimesSync(p, new Date(), new Date(Date.now() + 5000))
  writeFileSync(p, 'theirs')
  utimesSync(p, new Date(), new Date(Date.now() + 9000))
  expect(await writeFile(p, 'x', '\n', false, first.stamp)).toEqual({ conflict: true })
  expect(readFileSync(p, 'utf8')).toBe('theirs')
  const { stamp } = (await writeFile(p, 'x', '\n', false)) as { stamp: string }
  expect(readFileSync(p, 'utf8')).toBe('x')
  expect(await writeFile(p, 'y', '\n', false, stamp)).toHaveProperty('stamp')
})

test('a file deleted since it was read is written again', async () => {
  const p = join(dir, 'gone')
  expect(await writeFile(p, 'x', '\n', false, 'old')).toHaveProperty('stamp')
})

test('a file swapped in with the same time and size counts as changed', async () => {
  const same = new Date(1_700_000_000_000)
  const a = put('a1', 'old!')
  const b = put('b1', 'NEW!')
  for (const p of [a, b]) utimesSync(p, same, same)
  const before = await readFile(a)
  rmSync(a)
  renameSync(b, a)
  const after = await readFile(a)
  expect((after as { stamp: string }).stamp).not.toBe((before as { stamp: string }).stamp)
})
