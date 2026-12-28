import { expect, test, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '.' }, ipcMain: { handle: () => {} } }))
const { repoFor, withHidden } = await import('./notes')

const repo = (id: number, path: string, hidden = false) => ({ id, name: String(id), path, hidden })
const all = [repo(1, 'E:\\mono'), repo(2, 'E:\\mono\\inner'), repo(3, 'E:\\other')]

test.runIf(process.platform === 'win32')('a folder belongs to the innermost repo around it', () => {
  expect(repoFor('e:\\MONO', all)?.id).toBe(1)
  expect(repoFor('E:\\mono\\inner\\src', all)?.id).toBe(2)
  expect(repoFor('E:\\mono2', all)).toBeUndefined()
})

test.runIf(process.platform === 'win32')('among the TODOs: the open folder, recent ones, and those with TODOs that were not removed', () => {
  const repos = [repo(1, 'E:\\open', true), repo(2, 'E:\\recent'), repo(3, 'E:\\old'), repo(4, 'E:\\old-with-todo'), repo(5, 'E:\\removed', true), repo(6, 'E:\\old-with-note')]
  const item = (kind: 'todo' | 'note', repoId: number) => ({ id: repoId, kind, repoId, text: 't', done: true })
  const list = withHidden({ repos, items: [item('todo', 4), item('todo', 5), item('note', 6)] }, 1, ['E:\\recent\\sub'])
  expect(list.filter((r) => !r.hidden).map((r) => r.id)).toEqual([1, 2, 4])
})
