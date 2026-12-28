// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'
import { places, sections } from './notes'

vi.mock('../monaco/setup', async () => {
  const monaco = await import('monaco-editor/editor/editor.api')
  return { monaco, setupMonaco: async () => monaco }
})

test('sections: the open repo first, then by name, General last, no empty ones', () => {
  const repo = (id: number, name: string) => ({ id, name, path: `E:\\${name}`, hidden: false })
  const todo = (id: number, repoId: number | null) => ({ id, kind: 'todo' as const, repoId, text: 't', done: false })
  const list = {
    repos: [repo(1, 'zebra'), repo(2, 'Beta'), repo(3, 'alpha'), repo(4, 'empty')],
    current: 1,
    items: [todo(1, null), todo(2, 2), todo(3, 3), todo(4, 1), todo(5, 2), { ...todo(6, 4), kind: 'note' as const }]
  }
  expect(sections(list, 'todo').map((s) => [s.name, s.items.map((i) => i.id)])).toEqual([
    ['zebra', [4]], ['alpha', [3]], ['Beta', [2, 5]], ['General', [1]]
  ])
})

test('a removed folder has no place among the TODOs, but keeps its notes', () => {
  const list = {
    repos: [{ id: 1, name: 'gone', path: 'E:\\gone', hidden: true }],
    current: null,
    items: [{ id: 1, kind: 'todo' as const, repoId: 1, text: 't', done: false }, { id: 2, kind: 'note' as const, repoId: 1, text: 'n', done: false }]
  }
  expect(places(list, 'todo').map((p) => p.name)).toEqual(['General'])
  expect(sections(list, 'todo')).toEqual([])
  expect(sections(list, 'note').map((p) => p.name)).toEqual(['gone'])
})
