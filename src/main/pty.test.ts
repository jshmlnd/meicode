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
