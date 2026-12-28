import { expect, test } from 'vitest'
import { dapSource, execCommand, FIND, fromDapSource, parseUp, toHostPath, toInside, WRAP, type Inside } from './container'

const i = { root: 'E:\\GitHub\\proj', workspace: '/workspaces/proj' }

test.each([
  ['E:\\GitHub\\proj\\src\\a.ts', '/workspaces/proj/src/a.ts'],
  ['e:/github/PROJ/src/a.ts', '/workspaces/proj/src/a.ts'],
  ['E:\\GitHub\\proj', '/workspaces/proj'],
  ['E:\\GitHub\\proj\\', '/workspaces/proj']
])('the Windows path %s is %s inside', (host, inside) => {
  expect(toInside(i, host)).toBe(inside)
})

test.each(['E:\\GitHub\\proj2\\a', 'E:\\GitHub\\proj\\..\\x', 'E:\\other', 'src\\a.ts', '\\\\host\\share\\proj\\a', ''])('%s is not in the folder', (host) => {
  expect(toInside(i, host)).toBeNull()
})

test('a root with a trailing slash, or on a share, works the same', () => {
  expect(toInside({ root: 'E:\\GitHub\\proj\\', workspace: '/workspaces/proj' }, 'E:\\GitHub\\proj\\a')).toBe('/workspaces/proj/a')
  const share = { root: '\\\\host\\share\\proj', workspace: '/workspaces/proj' }
  expect(toInside(share, '\\\\host\\share\\proj\\a')).toBe('/workspaces/proj/a')
  expect(toInside(share, '\\\\host\\share2\\proj\\a')).toBeNull()
  expect(toHostPath(share, '/workspaces/proj/a')).toBe('\\\\host\\share\\proj\\a')
})

test('container paths come back to Windows, and only the real ones', () => {
  expect(toHostPath(i, '/workspaces/proj/src/a.ts')).toBe('E:\\GitHub\\proj\\src\\a.ts')
  expect(toHostPath(i, '/workspaces/proj')).toBe('E:\\GitHub\\proj')
  for (const bad of ['/workspaces/proj2/a', '/workspaces/proj/../etc', '/etc/passwd', 'proj/a', '']) expect(toHostPath(i, bad)).toBeNull()
})

const inside: Inside = { cli: 'devcontainer.cmd', root: 'E:\\GitHub\\my proj', workspace: '/workspaces/my proj', name: 'x' }

test('a command is one list of separate arguments', () => {
  const { file, args } = execCommand(inside, 'prettier', ['--stdin-filepath', '/workspaces/p/a.ts'], { cwd: '/workspaces/p', env: { A: '1', B: null, C: 'x=y' } })
  expect(file).toBe('devcontainer.cmd')
  expect(args).toEqual([
    'exec', '--workspace-folder', 'E:\\GitHub\\my proj', '--remote-env', 'A=1', '--remote-env', 'C=x=y',
    '--', 'sh', '-c', WRAP, '/workspaces/p', 'prettier', '--stdin-filepath', '/workspaces/p/a.ts'
  ])
})

test('what is in a command is never read by a shell: each value is its own argument', () => {
  const nasty = ['a b', 'x"; $(rm) `y` %PATH% & -n\n', '-rf', "it's"]
  const { args } = execCommand(inside, nasty[0]!, nasty.slice(1), { cwd: '/w s/$HOME', env: { K: 'v=1\nw' } })
  expect(args.slice(args.indexOf('--'))).toEqual(['--', 'sh', '-c', WRAP, '/w s/$HOME', ...nasty])
  expect(args).toContain('K=v=1\nw')
  expect(WRAP).toBe('cd "$0" && exec "$@"')
})

test('without a folder the command starts in the workspace', () => {
  const { args } = execCommand(inside, 'ls', [])
  expect(args.slice(args.indexOf(WRAP))).toEqual([WRAP, '/workspaces/my proj', 'ls'])
})

test('the lookup script takes the workspace and the names as arguments', () => {
  expect(FIND).toContain('node_modules/.bin')
  expect(FIND).toContain('command -v')
  expect(FIND).not.toMatch(/\$\{?\w*proj/)
})

test('the last JSON line of what `up` printed says how it went', () => {
  const ok = 'starting\n{"x":1}\n{"outcome":"success","containerId":"c1","remoteWorkspaceFolder":"/workspaces/proj"}\n'
  expect(parseUp(ok)).toEqual({ workspace: '/workspaces/proj' })
  expect(parseUp('{"outcome":"error","message":"boom","description":"d"}')).toEqual({ error: 'boom' })
  expect(parseUp('{"outcome":"error","description":"only d"}')).toEqual({ error: 'only d' })
  for (const bad of ['', 'plain text', '{"outcome":"success","containerId":"c"}', '{"outcome":"success","remoteWorkspaceFolder":"C:\\\\x"}', '{broken']) {
    expect(parseUp(bad)).toHaveProperty('error')
  }
})

test.each([
  ['C:\\r', 'src/a.py', 'C:\\r\\src\\a.py'],
  ['/workspaces/r', 'src/a.py', '/workspaces/r/src/a.py'],
  ['/workspaces/r/', 'a.py', '/workspaces/r/a.py']
])('a debug source in the style of %s', (root, path, source) => {
  expect(dapSource(root, path)).toBe(source)
  expect(fromDapSource(root, source)).toBe(path)
})

test('debug sources outside the root, or of the other style, are not the workspace', () => {
  expect(fromDapSource('C:\\r', 'c:/R/src/a.py')).toBe('src/a.py')
  expect(fromDapSource('/workspaces/r', '/workspaces/R/a.py')).toBeNull()
  for (const [root, p] of [['C:\\r', 'C:\\r2\\a'], ['C:\\r', 'C:\\r\\..\\a'], ['C:\\r', '/workspaces/r/a'], ['/workspaces/r', 'C:\\r\\a'], ['/workspaces/r', '/workspaces/r2/a'], ['/workspaces/r', '/workspaces/r/../a'], ['C:\\r', undefined]] as const) {
    expect(fromDapSource(root, p)).toBeNull()
  }
})
