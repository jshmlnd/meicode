import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { startSignalServer } from '../../e2e/signalServer.mjs'
import { registerLiveshareIpc } from './liveshare'
import type { WindowContext } from './windows'

const hoisted = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  listeners: new Map<string, (...args: any[]) => any>(),
  created: [] as unknown[][]
}))
vi.mock('electron', () => ({ ipcMain: { on: (c: string, f: (...a: any[]) => any) => hoisted.listeners.set(c, f) } }))
vi.mock('./ipc', () => ({ handle: (c: string, f: (...a: any[]) => any) => hoisted.handlers.set(c, f) }))
vi.mock('./windows', () => ({
  contextFor: (sender: unknown) => sender,
  send: (ctx: { sent: unknown[] }, _channel: string, message: unknown) => ctx.sent.push(message),
  createWindow: (...args: unknown[]) => hoisted.created.push(args)
}))

let server: Awaited<ReturnType<typeof startSignalServer>>
let url: string | null
beforeAll(async () => {
  server = await startSignalServer()
})
registerLiveshareIpc({ server: () => url, name: () => 'me' })
const call = async (channel: string, ctx: unknown, ...args: unknown[]) => hoisted.handlers.get(channel)!(ctx, ...args)
const post = (ctx: unknown, message: unknown) => hoisted.listeners.get('liveshare:send')!({ sender: ctx }, message)
const win = () => ({ sent: [] as any[], disposers: [] as (() => void)[], join: undefined }) as unknown as WindowContext & { sent: any[] }
const windows: (WindowContext & { sent: any[] })[] = []
const make = () => windows[windows.push(win()) - 1]!
afterEach(() => {
  windows.splice(0).forEach((w) => w.disposers.splice(0).forEach((d) => d()))
  hoisted.created.length = 0
})
const types = (w: { sent: any[] }) => w.sent.map((m) => m.type)
const local = () => (url = `ws://127.0.0.1:${server.port}`)

test('share returns a code, and the room has its host; ice arrives first', async () => {
  local()
  const host = make()
  const code = await call('liveshare:share', host)
  expect(code).toMatch(/^[A-Z2-9]{8}$/)
  expect(server.rooms.has(code)).toBe(true)
  expect(types(host)[0]).toBe('ice')
})

test('a second share in the same window is refused', async () => {
  local()
  const host = make()
  await call('liveshare:share', host)
  await expect(call('liveshare:share', host)).rejects.toThrow('already')
})

test('without a server it says how to set one up', async () => {
  url = null
  await expect(call('liveshare:share', make())).rejects.toThrow('liveshare.server')
  await expect(call('liveshare:join', make(), 'ABCDEFGH')).rejects.toThrow('liveshare.server')
})

test.each(['http://127.0.0.1:1', 'ws://example.com', 'wss:/x', 'nonsense'])('the server %s is refused', async (bad) => {
  url = bad
  await expect(call('liveshare:share', make())).rejects.toThrow('liveshare.server')
})

test('an unknown code is refused', async () => {
  local()
  await expect(call('liveshare:open', make(), 'ABCDEFGH')).rejects.toThrow('No LiveShare session')
})

test('join opens a window for a well-formed code only', async () => {
  local()
  await call('liveshare:join', make(), ' abcdefgh ')
  expect(hoisted.created).toEqual([[null, false, { code: 'ABCDEFGH' }]])
  await expect(call('liveshare:join', make(), 'short')).rejects.toThrow('code')
  expect(hoisted.created).toHaveLength(1)
})

test('messages go both ways', async () => {
  local()
  const [host, guest] = [make(), make()]
  const code = await call('liveshare:share', host)
  await call('liveshare:open', guest, code)
  post(guest, { type: 'hello', name: 'ann' })
  await expect.poll(() => types(host)).toContain('joiner')
  post(host, { type: 'allow', id: host.sent.find((m) => m.type === 'joiner').id })
  await expect.poll(() => types(guest)).toContain('allowed')
})

test('the state says the window\'s name, server and code to join', async () => {
  local()
  const w = make()
  expect(await call('liveshare:state', w)).toEqual({ server: url, name: 'me', join: null })
  w.join = { code: 'ABCDEFGH' } as never
  expect((await call('liveshare:state', w)).join).toBe('ABCDEFGH')
})

test('closing the host window ends the guests', async () => {
  local()
  const [host, guest] = [make(), make()]
  const code = await call('liveshare:share', host)
  await call('liveshare:open', guest, code)
  host.disposers.splice(0).forEach((d) => d())
  await expect.poll(() => types(guest)).toContain('ended')
})

test('stop closes the socket without reporting it as lost', async () => {
  local()
  const [host, guest] = [make(), make()]
  const code = await call('liveshare:share', host)
  await call('liveshare:open', guest, code)
  await call('liveshare:stop', host)
  await expect.poll(() => types(guest)).toContain('ended')
  expect(types(host)).not.toContain('closed')
  await call('liveshare:share', host) // possible again
})

test('a server that goes away is reported', async () => {
  const own = await startSignalServer()
  url = `ws://127.0.0.1:${own.port}`
  const host = make()
  await call('liveshare:share', host)
  await own.close()
  await expect.poll(() => types(host)).toContain('closed')
})

test('check refuses a link that leads out of the folder, and .git, and passes plain paths', async () => {
  const { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const outside = mkdtempSync(join(tmpdir(), 'ls-out-'))
  writeFileSync(join(outside, 'secret.txt'), 's')
  const root = mkdtempSync(join(tmpdir(), 'ls-root-'))
  mkdirSync(join(root, 'src'))
  symlinkSync(outside, join(root, 'docs'), 'junction')
  const ctx = { ...make(), root } as WindowContext
  await expect(call('liveshare:check', ctx, 'src')).resolves.toBeUndefined()
  await expect(call('liveshare:check', ctx, 'docs')).rejects.toThrow()
  await expect(call('liveshare:check', ctx, 'docs/secret.txt')).rejects.toThrow()
  await expect(call('liveshare:check', ctx, '.git/config')).rejects.toThrow()
  await expect(call('liveshare:check', ctx, '')).resolves.toBeUndefined()
})
