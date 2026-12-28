import { expect, test, vi } from 'vitest'
import { Rpc } from './rpc'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const setup = (request = async (_m: string, _p: unknown): Promise<unknown> => null, notify = (_m: string, _p: unknown) => {}) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sent: any[] = []
  return { rpc: new Rpc((m) => sent.push(m), { request, notify }), sent }
}
const token = () => {
  const listeners: (() => void)[] = []
  return {
    isCancellationRequested: false,
    onCancellationRequested: (l: () => void) => (listeners.push(l), { dispose() {} }),
    cancel: () => listeners.forEach((l) => l())
  }
}

test('answers find their questions, in any order', async () => {
  const { rpc, sent } = setup()
  const [a, b] = [rpc.request('a', { x: 1 }), rpc.request('b', {})]
  expect(sent).toMatchObject([{ jsonrpc: '2.0', method: 'a', params: { x: 1 } }, { method: 'b' }])
  rpc.receive({ jsonrpc: '2.0', id: sent[1].id, result: 'B' })
  rpc.receive({ jsonrpc: '2.0', id: sent[0].id, result: null })
  expect(await Promise.all([a, b])).toEqual([null, 'B'])
})

test('an error rejects with its message', async () => {
  const { rpc, sent } = setup()
  const a = rpc.request('a', {})
  rpc.receive({ jsonrpc: '2.0', id: sent[0].id, error: { code: -32602, message: 'no such file' } })
  await expect(a).rejects.toThrow('no such file')
})

test('cancelling tells the server, and the late answer is ignored', async () => {
  const { rpc, sent } = setup()
  const t = token()
  const a = rpc.request('a', {}, t as never)
  t.cancel()
  expect(await a).toBeNull()
  expect(sent[1]).toEqual({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id: sent[0].id } })
  rpc.receive({ jsonrpc: '2.0', id: sent[0].id, result: 1 })
  expect(await rpc.request('b', {}, { ...token(), isCancellationRequested: true } as never)).toBeNull()
  expect(sent.length).toBe(2)
})

test('questions of the server are answered, also when that fails', async () => {
  const { rpc, sent } = setup(async (method) => {
    if (method === 'bad') throw new Error('broken')
    if (method === 'unknown') throw Object.assign(new Error('Unknown method'), { code: -32601 })
    return undefined
  })
  rpc.receive({ jsonrpc: '2.0', id: 'x', method: 'fine', params: {} })
  rpc.receive({ jsonrpc: '2.0', id: 8, method: 'bad' })
  rpc.receive({ jsonrpc: '2.0', id: 9, method: 'unknown' })
  await vi.waitFor(() => expect(sent.length).toBe(3))
  expect(sent).toEqual([
    { jsonrpc: '2.0', id: 'x', result: null },
    { jsonrpc: '2.0', id: 8, error: { code: -32603, message: 'broken' } },
    { jsonrpc: '2.0', id: 9, error: { code: -32601, message: 'Unknown method' } }
  ])
})

test('nonsense is ignored, and so is a failing notification', () => {
  const notify = vi.fn(() => {
    throw new Error('x')
  })
  const { rpc, sent } = setup(undefined, notify)
  for (const m of [null, 5, 'x', [], {}, { id: 99, result: 1 }, { id: null, error: { message: 'x' } }]) rpc.receive(m)
  rpc.receive({ jsonrpc: '2.0', method: 'n', params: { a: 1 } })
  expect(notify).toHaveBeenCalledExactlyOnceWith('n', { a: 1 })
  expect(sent).toEqual([])
})

test('closing rejects what waits, and what comes later', async () => {
  const { rpc, sent } = setup()
  const a = rpc.request('a', {})
  rpc.close('gone')
  await expect(a).rejects.toThrow('gone')
  await expect(rpc.request('b', {})).rejects.toThrow('gone')
  rpc.notify('c', {})
  expect(sent.length).toBe(1)
})
