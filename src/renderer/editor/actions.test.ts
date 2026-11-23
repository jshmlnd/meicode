// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'
import { useStore } from '../store'

vi.mock('../monaco/setup', async () => {
  const monaco = await import('monaco-editor/editor/editor.api')
  return { monaco, setupMonaco: async () => monaco }
})

test('typing while "Save" on close is writing asks again instead of dropping it', async () => {
  const { close, open } = await import('./actions')
  const { getModel } = await import('./models')
  let finishWrite = () => {}
  const writeStarted = Promise.withResolvers<void>()
  const ask = vi.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(2)
  window.meicode = {
    workspace: { ask },
    fs: {
      read: async () => ({ kind: 'text', text: 'x', eol: '\n', bom: false, stamp: '1' }),
      write: () => {
        writeStarted.resolve()
        return new Promise((r) => (finishWrite = () => r({ stamp: '2' })))
      }
    }
  } as never
  open({ kind: 'file', path: 'a.txt' })
  const model = await getModel('a.txt')
  if (typeof model === 'string') throw new Error(model)
  const type = (text: string) => model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null)
  type('one')
  const closing = close('g1', 'file:a.txt')
  await writeStarted.promise
  type('one two')
  finishWrite()
  await closing
  expect(ask).toHaveBeenCalledTimes(2)
  expect(useStore.getState().editor.groups[0]!.tabs).toHaveLength(1)
  expect(model.getValue()).toBe('one two')
})
