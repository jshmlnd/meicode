import type { IPty } from '@lydell/node-pty'
import { ipcMain, type IpcMainEvent } from 'electron'
import { defaultShell, isOnPath, spawnPty } from './spawn'
import { contextFor, send, type WindowContext } from './windows'

type Handle = Pick<IPty, 'write' | 'resize' | 'kill'>
const ptys = new Map<number, { pty: Handle; ctx: WindowContext }>()
let nextId = 1

export function createPty(ctx: WindowContext, shell: string | null, cols: number, rows: number): number {
  // In a container: bash if it has one, else sh.
  const inside = { shell: 'sh', args: ['-c', 'exec "$(command -v bash || echo sh)"'] }
  const pty = spawnPty(ctx, { ...(ctx.container ? inside : { shell: defaultShell(shell, isOnPath) }), cols, rows })
  const { id, print, end } = openTerminal(ctx, pty)
  pty.onData(print)
  pty.onExit(({ exitCode }) => end(exitCode))
  return id
}

/** A terminal in the window; whoever opens it feeds it and gets what is typed. */
export function openTerminal(ctx: WindowContext, pty: Handle) {
  const id = nextId++
  ptys.set(id, { pty, ctx })
  return {
    id,
    print: (data: string) => send(ctx, 'pty:data', id, data),
    end: (exitCode = 0) => {
      ptys.delete(id)
      send(ctx, 'pty:exit', id, exitCode)
    }
  }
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
