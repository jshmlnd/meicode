import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { listFiles, MAX_MATCHES, searchText } from './search'

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'meicode-search-'))
  for (const [p, text] of Object.entries({ '.git/HEAD': 'x', ...files })) {
    mkdirSync(dirname(join(dir, p)), { recursive: true })
    writeFileSync(join(dir, p), text)
  }
  return dir
}

test('lists hidden files but not ignored ones or .git', async () => {
  const dir = folder({ '.gitignore': 'out/\n', 'src/a b.ts': '', 'out/x.js': '', '.env.example': '' })
  expect((await listFiles(dir)).sort()).toEqual(['.env.example', '.gitignore', 'src/a b.ts'])
})

test('an empty folder lists nothing', async () => {
  expect(await listFiles(folder({}))).toEqual([])
})

const plain = { regex: false, caseSensitive: true }

test('finds every match with 1-based positions, skipping ignored files', async () => {
  const dir = folder({ 'src/a.ts': 'foo\nbar foo foo\n', '.gitignore': 'ignored/\n', 'ignored/x.ts': 'foo' })
  expect(await searchText(dir, 'foo', plain)).toEqual([
    { path: 'src/a.ts', line: 1, column: 1, preview: 'foo' },
    { path: 'src/a.ts', line: 2, column: 5, preview: 'bar foo foo' },
    { path: 'src/a.ts', line: 2, column: 9, preview: 'bar foo foo' }
  ])
})

test('case', async () => {
  const dir = folder({ 'a.txt': 'FOO\n' })
  expect(await searchText(dir, 'foo', plain)).toEqual([])
  expect(await searchText(dir, 'foo', { ...plain, caseSensitive: false })).toHaveLength(1)
})

test('plain text is not a pattern, regex is', async () => {
  const dir = folder({ 'a.txt': 'axb\n' })
  expect(await searchText(dir, 'a.b', plain)).toEqual([])
  expect(await searchText(dir, 'a.b', { ...plain, regex: true })).toHaveLength(1)
})

test('a path with a space, CRLF, and a query that looks like a flag', async () => {
  const dir = folder({ 'my dir/f.txt': 'x --help\r\n' })
  expect(await searchText(dir, '--help', plain)).toEqual([
    { path: 'my dir/f.txt', line: 1, column: 3, preview: 'x --help' }
  ])
})

test('the column counts characters, not bytes', async () => {
  const dir = folder({ 'a.txt': 'é😀 foo\n' })
  expect((await searchText(dir, 'foo', plain))[0]!.column).toBe(5)
})

test('a bad pattern is reported', async () => {
  await expect(searchText(folder({ 'a.txt': 'x' }), '(', { ...plain, regex: true })).rejects.toThrow('regex parse error')
})

test('results are capped, also within one huge file', async () => {
  const dir = folder({ 'a.txt': 'foo foo\n'.repeat(3000) })
  expect(await searchText(dir, 'foo', plain)).toHaveLength(MAX_MATCHES)
})

test('a minified file does not freeze the app', async () => {
  const dir = folder({ 'app.min.js': 'e=1;'.repeat(500_000) })
  const started = performance.now()
  const found = await searchText(dir, 'e', plain)
  expect(found).toHaveLength(MAX_MATCHES)
  expect(found.slice(0, 3).map((m) => m.column)).toEqual([1, 5, 9])
  expect(performance.now() - started).toBeLessThan(2000)
})

test('columns stay right with several matches after wide characters', async () => {
  const dir = folder({ 'a.txt': 'é foo 😀 foo foo@' })
  expect((await searchText(dir, 'foo', plain)).map((m) => m.column)).toEqual([3, 10, 14])
})
