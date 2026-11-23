import { expect, test } from 'vitest'
import { parseStatusV2 } from './git-parse'

const z = (...lines: string[]) => lines.join('\0') + '\0'

test('every kind of entry', () => {
  expect(
    parseStatusV2(
      z(
        '# branch.oid abc',
        '# branch.head main',
        '# branch.upstream origin/main',
        '# branch.ab +2 -1',
        '1 .M N... 100644 100644 100644 h1 h2 src/a.ts',
        '1 A. N... 000000 100644 100644 0 h3 new file.ts',
        '2 R. N... 100644 100644 100644 h4 h5 R100 b.ts',
        'old b.ts',
        'u UU N... 1 2 3 4 h1 h2 h3 conflict.ts',
        'u AA N... 1 2 3 4 h1 h2 h3 both added.ts',
        '? untracked.txt'
      )
    )
  ).toEqual({
    branch: 'main',
    upstream: 'origin/main',
    ahead: 2,
    behind: 1,
    files: [
      { path: 'src/a.ts', index: '.', worktree: 'M' },
      { path: 'new file.ts', index: 'A', worktree: '.' },
      { path: 'b.ts', index: 'R', worktree: '.', origPath: 'old b.ts' },
      { path: 'conflict.ts', index: 'U', worktree: 'U' },
      { path: 'both added.ts', index: 'U', worktree: 'U' },
      { path: 'untracked.txt', index: '?', worktree: '?' }
    ]
  })
})

test('detached, no upstream', () => {
  expect(parseStatusV2(z('# branch.oid abc', '# branch.head (detached)'))).toEqual({
    branch: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    files: []
  })
})

test('an upstream that was deleted has no counts', () => {
  expect(parseStatusV2(z('# branch.head x', '# branch.upstream origin/x'))).toMatchObject({ upstream: 'origin/x', ahead: 0, behind: 0 })
})

test('paths are relative to the opened folder', () => {
  const status = parseStatusV2(z('# branch.head x', '? app/a.ts', '? root.txt'), 'app/')
  expect(status.files.map((f) => f.path)).toEqual(['a.ts', '../root.txt'])
})
