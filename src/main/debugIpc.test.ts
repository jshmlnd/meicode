import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, test, vi } from 'vitest'
import { registerDebugIpc } from './debug'
import { tempFolder } from './testing'
import type { WindowContext } from './windows'

const handlers = vi.hoisted(() => new Map<string, (...args: any[]) => any>())
vi.mock('electron', () => ({ ipcMain: { on: () => {} } }))
vi.mock('./ipc', () => ({ handle: (channel: string, fn: (...args: any[]) => any) => handlers.set(channel, fn), rootOf: (ctx: WindowContext) => ctx.root }))
vi.mock('./lsp', async (real) => ({ ...(await real<object>()), isTrusted: async () => true }))
vi.mock('./windows', () => ({ send: () => {}, contextFor: () => null }))
vi.mock('./pty', () => ({ openTerminal: () => {} }))

registerDebugIpc(() => resolve('e2e/fakeAdapter.mjs'))
const start = (ctx: WindowContext) => handlers.get('debug:start')!(ctx, 'js') as Promise<{ run: number }>
const window = () => ({ root: tempFolder(), disposers: [] as (() => void)[] }) as unknown as WindowContext
const adapters = () =>
  execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*fakeAdapter.mjs*meicode-dap-*' -and $_.ParentProcessId -eq ${process.pid} }).Count`], {
    encoding: 'utf8',
    windowsHide: true
  }).trim()

test('of two starts at once only the newer one is left running', async () => {
  const ctx = window()
  const [first, second] = await Promise.allSettled([start(ctx), start(ctx)])
  expect(first.status).toBe('rejected')
  expect(second.status).toBe('fulfilled')
  await expect.poll(adapters, { timeout: 15_000, interval: 500 }).toBe('1')
  ctx.disposers.splice(0).forEach((d) => d())
  await expect.poll(adapters, { timeout: 15_000, interval: 500 }).toBe('0')
}, 60_000)

test('a window that closes while the adapter starts leaves nothing running', async () => {
  const ctx = window()
  const starting = start(ctx).then(() => 'started', () => 'dropped')
  await new Promise((r) => setTimeout(r, 10))
  ctx.disposers.splice(0).forEach((d) => d())
  expect(await starting).toBe('dropped')
  await expect.poll(adapters, { timeout: 15_000, interval: 500 }).toBe('0')
}, 60_000)
