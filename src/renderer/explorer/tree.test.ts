import { expect, test } from 'vitest'
import { dirsToRefresh, parentDir, sortEntries } from './tree'

const entry = (name: string, isDir = false) => ({ name, path: name, isDir })

test('folders first, natural order, .git hidden', () => {
  const input = [entry('b.txt'), entry('A', true), entry('file10'), entry('file2'), entry('a.txt'), entry('B', true), entry('.git', true)]
  expect(sortEntries(input).map((e) => e.name)).toEqual(['A', 'B', 'a.txt', 'b.txt', 'file2', 'file10'])
})

test('a worktree .git file is hidden too, .gitignore is not', () => {
  expect(sortEntries([entry('.git'), entry('.gitignore')]).map((e) => e.name)).toEqual(['.gitignore'])
})

test('parentDir', () => {
  expect([parentDir('a/b/c.ts'), parentDir('c.ts')]).toEqual(['a/b', ''])
})

test('after lost events every loaded folder refreshes', () => {
  expect(dirsToRefresh([{ type: 'change', path: '' }], new Set(['', 'src']))).toEqual(['', 'src'])
})

test('only loaded parents of added or removed entries refresh', () => {
  const loaded = new Set(['', 'src', 'src/deep'])
  expect(
    dirsToRefresh(
      [
        { type: 'add', path: 'src/new.ts' },
        { type: 'unlink', path: 'src/deep/old.ts' },
        { type: 'add', path: 'node_modules/x/y.js' },
        { type: 'change', path: 'readme.md' },
        { type: 'change', path: '.git' }
      ],
      loaded
    )
  ).toEqual(['src', 'src/deep'])
})
