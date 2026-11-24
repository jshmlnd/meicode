import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { agentPath, canonicalRel, resolveInWorkspace, toRel } from './paths'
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

test('the agent reaches ordinary files, dot files included', () => {
  const dir = realpathSync.native(tempFolder({ 'src/a.ts': '', '.gitignore': '', '.github/x.yml': '' }))
  for (const rel of ['src/a.ts', 'src/new/b.ts', '.gitignore', '.github/x.yml', 'src/.gitkeep', 'a.git/x']) {
    expect(agentPath(dir, rel)).toBe(join(dir, rel))
  }
})

test.each(['.git', '.GIT/config', 'sub/.git/hooks/pre-commit', '.git./config', '.git /config', '.git . ./config'])(
  'the agent cannot reach %j',
  (rel) => {
    expect(() => agentPath(tempFolder(), rel)).toThrow('The .git folder is off limits.')
    expect(() => agentPath(tempFolder({ '.git/config': '', 'sub/.git/config': '' }), rel)).toThrow('The .git folder is off limits.')
  }
)

test('a short name of .git does not help', () => {
  const dir = tempFolder({ '.git/config': '' })
  // Only on drives that make short names.
  if (existsSync(join(dir, 'GIT~1'))) expect(() => agentPath(dir, 'GIT~1/config')).toThrow('The .git folder is off limits.')
})

test('a link does not lead the agent out, or into .git', () => {
  const [dir, outside] = [tempFolder({ '.git/config': '', 'in/a.txt': '' }), tempFolder({ 'x.txt': '' })]
  symlinkSync(outside, join(dir, 'out'), 'junction')
  symlinkSync(join(dir, '.git'), join(dir, 'g'), 'junction')
  symlinkSync(join(dir, 'in'), join(dir, 'fine'), 'junction')
  for (const rel of ['out/x.txt', 'out/new.txt', 'out']) expect(() => agentPath(dir, rel)).toThrow('outside workspace')
  for (const rel of ['g/config', 'g/hooks/new']) expect(() => agentPath(dir, rel)).toThrow('The .git folder is off limits.')
  expect(agentPath(dir, 'fine/a.txt')).toBe(join(realpathSync.native(dir), 'in', 'a.txt'))
})

test.each(['../x', 'C:/x', 'a.ts:stream', '\\\\server\\share'])('the agent stays inside: %j', (rel) => {
  expect(() => agentPath(tempFolder(), rel)).toThrow('outside workspace')
})
