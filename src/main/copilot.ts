import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, ipcMain } from 'electron'
import { frame, readMessages } from './lsp'
import { handle } from './ipc'
import { log } from './output'
import { killTree, spawnServer } from './spawn'
import { contextFor, send, type WindowContext } from './windows'

/** GitHub's own language server for Copilot, which build/copilot.mjs puts there. Its programs cannot run from inside the archive. */
const server = () =>
  (process.env['MEICODE_E2E'] && process.env['MEICODE_COPILOT']) ||
  join(app.getAppPath().replace(/app\.asar$/, 'app.asar.unpacked'), 'resources', 'copilot', 'dist', 'language-server.js')

// shortcut: a process for each window that uses Copilot; share one if its memory (about 150 MB) becomes a problem
const running = new WeakMap<WindowContext, ChildProcess>()

/** Always a new one: a page that loaded anew has to begin from the start, and a program begins only once. */
function start(ctx: WindowContext): void {
  const main = server()
  if (!existsSync(main)) throw new Error('GitHub Copilot is missing. Install Meicode again.')
  const before = running.get(ctx)
  running.delete(ctx)
  if (before) killTree(before)
  // Not in the opened folder: nothing in there may change what the program does.
  const child = spawnServer(main, ['--stdio'], dirname(main))
  running.set(ctx, child)
  const own = () => running.get(ctx) === child
  readMessages(child, 'Copilot', (m) => own() && send(ctx, 'copilot:message', m), (text) => log(ctx, 'AI', text))
  const ended = () => {
    if (!own()) return
    running.delete(ctx)
    send(ctx, 'copilot:exit')
  }
  child.on('error', (e) => {
    log(ctx, 'AI', `Copilot: ${e.message}`)
    ended()
  })
  child.on('exit', ended)
  ctx.disposers.push(() => {
    if (!own()) return
    running.delete(ctx)
    killTree(child)
  })
}

export function registerCopilotIpc(): void {
  handle('copilot:start', start)
  ipcMain.on('copilot:send', (e, message: unknown) => running.get(contextFor(e.sender))?.stdin!.write(frame(message)))
}
