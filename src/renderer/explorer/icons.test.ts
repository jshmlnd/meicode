import { expect, test } from 'vitest'
import { fileIcon, folderIcon } from './icons'

test.each([
  ['app.ts', 'typescript'],
  ['types.d.ts', 'typescript-def'],
  ['MAIN.PY', 'python'],
  ['App.tsx', 'react_ts'],
  ['package.json', 'nodejs'],
  ['data.json', 'json'],
  ['my.notes.md', 'markdown'],
  ['run.sh', 'console'],
  ['query.sql', 'database'],
  ['mystery.zzz', 'file'],
  ['noextension', 'file'],
  // Object property names must not be mistaken for entries.
  ['constructor', 'file'],
  ['x.constructor', 'file']
])('%s', (name, icon) => expect(fileIcon(name)).toBe(icon))

test('the 23 languages do not share one generic icon', () => {
  const samples = 'js ts php rb py java cs go c cpp rs swift kt dart sql r jl html json md css lua sh'.split(' ')
  const icons = samples.map((ext) => fileIcon(`a.${ext}`))
  expect(icons).not.toContain('file')
  expect(new Set(icons).size).toBe(samples.length)
})

test('folders, open and closed', () => {
  expect([folderIcon('src', false), folderIcon('src', true)]).toEqual(['folder-src', 'folder-src-open'])
  expect([folderIcon('whatever', false), folderIcon('whatever', true)]).toEqual(['folder', 'folder-open'])
  expect(folderIcon('constructor', false)).toBe('folder')
})
