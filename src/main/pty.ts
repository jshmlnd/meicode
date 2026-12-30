import type { IPty } from '@lydell/node-pty'
import { ipcMain, type IpcMainEvent } from 'electron'
import { defaultShell, isOnPath, spawnPty } from './spawn'
import { contextFor, send, type WindowContext } from './windows'

type Handle = Pick<IPty, 'write' | 'resize' | 'kill'>
type Busy = () => boolean | Promise<boolean>
const ptys = new Map<number, { pty: Handle; ctx: WindowContext; busy: Busy }>()
let nextId = 1

/** Whether a program runs in the shell. What the shell does itself, such as Start-Sleep, does not show. */
async function runsProgram(pty: IPty, shell: string): Promise<boolean> {
  // node-pty asks this itself when it ends a terminal, but has no public way to.
  const { _agent } = pty as unknown as { _agent: { _getConsoleProcessList(): Promise<number[]> } }
  // The shell and the helper that looks are always there. Git's bin\bash.exe starts the real bash as a second program.
  const idle = /[\\/]git[\\/]bin[\\/](ba)?sh(\.exe)?$/i.test(shell) ? 3 : 2
  return (await _agent._getConsoleProcessList()).length > idle
}

export function createPty(ctx: WindowContext, shell: string | null, cols: number, rows: number): number {
  // In a container: bash if it has one, else sh.
  const inside = { shell: 'sh', args: ['-c', 'exec "$(command -v bash || echo sh)"'] }
  const program = defaultShell(shell, isOnPath)
  const pty = spawnPty(ctx, { ...(ctx.container ? inside : { shell: program }), cols, rows })
  // shortcut: what runs inside a container cannot be seen from here, so it counts as busy; ask the container if that annoys.
  const { id, print, end } = openTerminal(ctx, pty, ctx.container ? undefined : () => runsProgram(pty, program))
  pty.onData(print)
  pty.onExit(({ exitCode }) => end(exitCode))
  return id
}

/** A terminal in the window; whoever opens it feeds it and gets what is typed. Unless `busy` says otherwise, it is busy until it ends. */
export function openTerminal(ctx: WindowContext, pty: Handle, busy: Busy = () => true) {
  const id = nextId++
  ptys.set(id, { pty, ctx, busy })
  return {
    id,
    print: (data: string) => send(ctx, 'pty:data', id, data),
    end: (exitCode = 0) => {
      ptys.delete(id)
      send(ctx, 'pty:exit', id, exitCode)
    }
  }
}

/** Whether closing the terminal would stop something. */
export async function isBusy(ctx: WindowContext, id: number): Promise<boolean> {
  const entry = ptys.get(id)
  return entry?.ctx === ctx && (await entry.busy())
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
