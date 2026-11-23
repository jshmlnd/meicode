import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { canonicalRel, resolveInWorkspace, toRel } from './paths'
import { tempFolder } from './testing'

const root = 'C:\\ws\\proj'

test('resolves inside the workspace', () => {
  expect(resolveInWorkspace(root, 'src/a.ts')).toBe('C:\\ws\\proj\\src\\a.ts')
  expect(resolveInWorkspace(root, '')).toBe(root)
  expect(resolveInWorkspace(root, '..foo/a')).toBe('C:\\ws\\proj\\..foo\\a')
  expect(resolveInWorkspace('C:\\', 'a.txt')).toBe('C:\\a.txt')
})

test.each([
  '../x', 'src/../../x', 'C:\\Windows\\x', '/etc/passwd', '\\\\server\\share\\x', '..\\x', '../proj2/x',
  '..', 'C:x', 'D:x', 'D:\\x', '\\\\?\\C:\\x', 'a\0b', 'a.txt:stream'
])('rejects %j', (rel) => {
  expect(() => resolveInWorkspace(root, rel)).toThrow('outside workspace')
})

test('rejects non-strings sent over IPC', () => {
  expect(() => resolveInWorkspace(root, undefined as unknown as string)).toThrow('outside workspace')
})

test('toRel uses forward slashes', () => {
  expect(toRel(root, 'C:\\ws\\proj\\src\\a b.ts')).toBe('src/a b.ts')
})

test.each(['src/new.txt', './src//new.txt', 'SRC/New.TXT', 'src/x/../new.txt', ['src', 'new.txt'].join(String.fromCharCode(92))])(
  '%s names the one file the explorer shows',
  (typed) => {
    const root = tempFolder()
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src', 'new.txt'), '')
    expect(canonicalRel(root, resolveInWorkspace(root, typed))).toBe('src/new.txt')
  }
)
