import { expect, test } from 'vitest'
import { resolveInWorkspace, toRel } from './paths'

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
