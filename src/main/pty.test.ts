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
