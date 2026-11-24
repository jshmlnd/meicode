import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { AiRequest } from '../../shared/api'
import { proxyFetch } from './fetch'

type Listener = (id: string, chunk: Uint8Array | null, error?: string) => void
const listeners = new Set<Listener>()
const requests: AiRequest[] = []
const aborted: string[] = []
let reply: () => Promise<{ status: number; headers: Record<string, string> }>
const bytes = (text: string) => new TextEncoder().encode(text)
const chunk = (c: Uint8Array | null, error?: string, id = requests.at(-1)!.id) => [...listeners].forEach((l) => l(id, c, error))

beforeEach(() => {
  reply = async () => ({ status: 200, headers: { 'content-type': 'text/plain' } })
  vi.stubGlobal('window', {
    meicode: {
      ai: {
        fetch: (req: AiRequest) => (requests.push(req), reply()),
        abort: (id: string) => aborted.push(id),
        onChunk: (l: Listener) => (listeners.add(l), () => listeners.delete(l))
      }
    }
  })
})
afterEach(() => {
  expect(listeners.size).toBe(0)
  requests.length = aborted.length = 0
})

test('sends the request and streams the answer', async () => {
  // A chunk may arrive before the reply does.
  reply = async () => (chunk(bytes('a')), { status: 201, headers: { x: 'y' } })
  const r = await proxyFetch('openai')('https://x/v1/a', { method: 'POST', headers: { A: 'b' }, body: '{}' })
  expect(requests[0]).toMatchObject({ provider: 'openai', url: 'https://x/v1/a', method: 'POST', headers: { a: 'b' }, body: '{}' })
  expect([r.status, r.headers.get('x')]).toEqual([201, 'y'])
  chunk(bytes('b'))
  chunk(bytes('other'), undefined, 'another request')
  chunk(null)
  expect(await r.text()).toBe('ab')
})

test('an error in the middle reaches the reader', async () => {
  const r = await proxyFetch('openai')('https://x/v1/a')
  chunk(bytes('a'))
  chunk(null, 'connection lost')
  await expect(r.text()).rejects.toThrow('connection lost')
})

test('a refused request rejects with what went wrong', async () => {
  reply = () => Promise.reject(new Error("Error invoking remote method 'ai:fetch': Error: Add a key for OpenAI first."))
  await expect(proxyFetch('openai')('https://x/v1/a')).rejects.toThrow(/^Add a key for OpenAI first\.$/)
})

test('aborting before the reply', async () => {
  reply = () => new Promise(() => {})
  const c = new AbortController()
  const pending = proxyFetch('openai')('https://x/v1/a', { signal: c.signal })
  await Promise.resolve()
  c.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(aborted).toEqual([requests[0]!.id])
  await expect(proxyFetch('openai')('https://x/v1/a', { signal: c.signal })).rejects.toMatchObject({ name: 'AbortError' })
})

test('aborting in the middle, and a reader that stops', async () => {
  const c = new AbortController()
  const r = await proxyFetch('openai')('https://x/v1/a', { signal: c.signal })
  c.abort()
  await expect(r.text()).rejects.toMatchObject({ name: 'AbortError' })
  const again = await proxyFetch('openai')('https://x/v1/a')
  await again.body!.cancel()
  expect(aborted.length).toBe(2)
})

test('an answer without a body', async () => {
  reply = async () => ({ status: 204, headers: {} })
  const r = await proxyFetch('openai')('https://x/v1/a')
  expect(r.status).toBe(204)
  chunk(null)
})
