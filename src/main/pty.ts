import type { IPty } from '@lydell/node-pty'
import { ipcMain, type IpcMainEvent } from 'electron'
import { defaultShell, isOnPath, spawnPty } from './spawn'
import { contextFor, send, type WindowContext } from './windows'

const ptys = new Map<number, { pty: IPty; ctx: WindowContext }>()
let nextId = 1

export function createPty(ctx: WindowContext, shell: string | null, cols: number, rows: number): number {
  const pty = spawnPty(ctx, { shell: defaultShell(shell, isOnPath), cols, rows })
  const id = nextId++
  ptys.set(id, { pty, ctx })
  pty.onData((data) => send(ctx, 'pty:data', id, data))
  pty.onExit(({ exitCode }) => {
    ptys.delete(id)
    send(ctx, 'pty:exit', id, exitCode)
  })
  return id
}

export function registerPtyEvents(): void {
  // A window may only touch its own terminals.
  const owned = (e: IpcMainEvent, id: number) => {
    const entry = ptys.get(id)
    return entry && entry.ctx === contextFor(e.sender) ? entry.pty : undefined
  }
  ipcMain.on('pty:write', (e, id: number, data: string) => owned(e, id)?.write(data))
  ipcMain.on('pty:resize', (e, id: number, cols: number, rows: number) => {
    try {
      if (cols > 0 && rows > 0) owned(e, id)?.resize(cols, rows)
    } catch {
      // The shell has exited; its exit event is on the way.
    }
  })
  ipcMain.on('pty:kill', (e, id: number) => owned(e, id)?.kill())
}
