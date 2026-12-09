import { expect, test } from 'vitest'
import { toPath, toUri } from './uri'

const root = 'E:\\a b\\repo'

test('a path and its address', () => {
  expect(toUri(root, '')).toBe('file:///E:/a%20b/repo')
  for (const path of ['src/a.ts', 'ü/#?&%.ts', '[id]/(x).tsx', 'a;b.ts', "it's.ts"]) expect(toPath(root, toUri(root, path))).toBe(path)
})

test.each([
  ['file:///e%3A/a%20b/repo/src/a.ts', 'src/a.ts'], ['file:///E:/A%20B/REPO/Src/a.ts', 'Src/a.ts'], ['file:///e:/a b/repo/a.ts', 'a.ts'],
  ['file:///E:/a%20b/repo', ''], ['file:///E:/a%20b/repo/', '']
])('%s is %j', (uri, path) => {
  expect(toPath(root, uri)).toBe(path)
})

test.each([
  'file:///F:/a%20b/repo/a.ts', 'file:///E:/a%20b/repo2/a.ts', 'file:///E:/a%20b/x.ts', 'bundled:///libs/lib.d.ts', 'file://server/a%20b/repo/a.ts',
  'file:///E:/a%20b/repo/../x.ts', 'file:///E:/a%20b/repo/%2e%2e/x.ts', 'http://x/', 'x', '', 'file:///E:/a%20b/repo/%zz', 'file:///E:/a%20b/repo/a%5C..%5C..%5Cx'
])('%s is outside', (uri) => {
  expect(toPath(root, uri)).toBeNull()
})

test('other kinds of roots', () => {
  expect(toPath('\\\\server\\share\\r', toUri('\\\\server\\share\\r', 'a.ts'))).toBe('a.ts')
  expect(toPath('E:\\', toUri('E:\\', 'a.ts'))).toBe('a.ts')
})

test('in a container the root is a posix path: addresses have three slashes and read back, case matters', () => {
  const posix = '/workspaces/my proj'
  expect(toUri(posix, '')).toBe('file:///workspaces/my%20proj')
  expect(toUri(posix, 'src/ü.ts')).toBe('file:///workspaces/my%20proj/src/%C3%BC.ts')
  for (const path of ['src/a.ts', 'ü/#?&%.ts']) expect(toPath(posix, toUri(posix, path))).toBe(path)
  expect(toPath(posix, 'file:///workspaces/my%20proj/a.ts')).toBe('a.ts')
  expect(toPath(posix, 'file:///workspaces/My%20proj/a.ts')).toBeNull()
  expect(toPath(posix, 'file:///workspaces/my%20proj2/a.ts')).toBeNull()
  expect(toPath(posix, 'file:///workspaces/my%20proj/../x')).toBeNull()
})
