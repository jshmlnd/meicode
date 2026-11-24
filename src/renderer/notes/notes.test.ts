// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'
import { sections } from './notes'

vi.mock('../monaco/setup', async () => {
  const monaco = await import('monaco-editor/editor/editor.api')
  return { monaco, setupMonaco: async () => monaco }
})

test('sections: the open repo first, then by name, General last, no empty ones', () => {
  const repo = (id: number, name: string) => ({ id, name, path: `E:\\${name}` })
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
