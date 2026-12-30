import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'

const ipcMain = new EventEmitter()
vi.mock('electron', () => ({ ipcMain }))
const ctx = { root: process.cwd(), disposers: [] }
vi.mock('./windows', () => ({ contextFor: () => ctx, send: () => {} }))

test('resizing a terminal whose shell just exited does not crash the app', async () => {
  const { createPty, registerPtyEvents } = await import('./pty')
  registerPtyEvents()
  const id = createPty(ctx as never, 'cmd.exe', 80, 24)
  ipcMain.emit('pty:write', {}, id, 'exit' + String.fromCharCode(13))
  const until = Date.now() + 3000
  while (Date.now() < until) {
    expect(() => ipcMain.emit('pty:resize', {}, id, 90, 30)).not.toThrow()
    ipcMain.emit('pty:write', {}, id, 'x')
    await new Promise((r) => setTimeout(r, 5))
  }
}, 10_000)

test('a fed terminal passes keys, size and closing on until it ends', async () => {
  const { openTerminal, registerPtyEvents } = await import('./pty')
  registerPtyEvents()
  const handle = { write: vi.fn(), resize: vi.fn(), kill: vi.fn() }
  const { id, end } = openTerminal(ctx as never, handle)
  ipcMain.emit('pty:write', {}, id, 'y')
  ipcMain.emit('pty:resize', {}, id, 90, 30)
  ipcMain.emit('pty:kill', {}, id)
  expect([handle.write.mock.lastCall, handle.resize.mock.lastCall, handle.kill.mock.calls.length > 0]).toEqual([['y'], [90, 30], true])
  end()
  handle.write.mockClear()
  ipcMain.emit('pty:write', {}, id, 'late')
  expect(handle.write).not.toHaveBeenCalled()
})

test('a terminal is busy while a program runs in it, and only its own window can ask', async () => {
  const { createPty, isBusy, registerPtyEvents } = await import('./pty')
  // The tests before this one listen too, and would type the command again.
  ipcMain.removeAllListeners()
  registerPtyEvents()
  const id = createPty(ctx as never, 'cmd.exe', 80, 24)
  const busy = (is: boolean) => expect.poll(() => isBusy(ctx as never, id), { timeout: 8000 }).toBe(is)
  try {
    await new Promise((r) => setTimeout(r, 1000))
    await busy(false)
    ipcMain.emit('pty:write', {}, id, 'ping -n 4 127.0.0.1\r')
    await busy(true)
    expect(await isBusy({} as never, id)).toBe(false)
    await busy(false)
  } finally {
    ipcMain.emit('pty:kill', {}, id)
  }
}, 30_000)

test('a fed terminal is busy until it ends', async () => {
  const { isBusy, openTerminal } = await import('./pty')
  const { id, end } = openTerminal(ctx as never, { write: vi.fn(), resize: vi.fn(), kill: vi.fn() })
  expect(await isBusy(ctx as never, id)).toBe(true)
  end()
  expect(await isBusy(ctx as never, id)).toBe(false)
})
