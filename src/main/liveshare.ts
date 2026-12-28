import { randomInt } from 'node:crypto'
import { ipcMain } from 'electron'
import { newCode } from '../shared/room'
import { handle } from './ipc'
import { agentPath } from './paths'
import { contextFor, createWindow, send, type WindowContext } from './windows'

const SETUP = 'Put the wss:// address of your LiveShare server in Settings > Preferences > LiveShare server (liveshare.server).'
const SERVER = /^(wss:\/\/[^/\s]+|ws:\/\/(127\.0\.0\.1|localhost)(:\d+)?)(\/\S*)?$/
const CODE = /^[A-Z2-9]{8}$/

interface Link { send(message: unknown): void; close(): void }

const refusal = (code: number): string =>
  code === 4404 ? 'No LiveShare session with that code.' : code === 4409 ? 'That code is in use. Try again.' : 'Could not reach the LiveShare server.'

/** Resolves after the server has accepted this socket (its first message, the ICE servers, arrived). */
function connect(url: string, onMessage: (m: unknown) => void, onClose: () => void): Promise<Link> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    let ready = false
    const link: Link = { send: (m) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m)), close: () => ws.close() }
    const timer = setTimeout(() => ws.close(), 10_000)
    ws.onmessage = (e) => {
      let m: unknown
      try {
        m = JSON.parse(String(e.data))
      } catch {
        return
      }
      if (!ready) {
        ready = true
        clearTimeout(timer)
        resolve(link)
      }
      onMessage(m)
    }
    ws.onclose = (e) => {
      clearTimeout(timer)
      if (ready) onClose()
      else reject(new Error(refusal(e.code)))
    }
  })
}

export function registerLiveshareIpc(settings: { server: () => string | null; name: () => string }): void {
  const links = new WeakMap<WindowContext, Link>()
  const server = (): string => {
    const s = settings.server()
    if (!s || !SERVER.test(s)) throw new Error(SETUP)
    return s.replace(/\/$/, '')
  }
  async function open(ctx: WindowContext, code: string, role: 'host' | 'guest'): Promise<void> {
    if (links.has(ctx)) throw new Error('This window is already in a LiveShare session.')
    const url = `${server()}/s/${code}?role=${role}`
    const gone = () => {
      if (links.get(ctx) !== link) return
      links.delete(ctx)
      send(ctx, 'liveshare:message', { type: 'closed' })
    }
    const link = await connect(url, (m) => send(ctx, 'liveshare:message', m), gone)
    links.set(ctx, link)
    ctx.disposers.push(() => {
      if (links.get(ctx) === link) links.delete(ctx)
      link.close()
    })
  }
  const stop = (ctx: WindowContext) => {
    const link = links.get(ctx)
    links.delete(ctx)
    link?.close()
  }

  handle('liveshare:state', (ctx) => ({ server: settings.server(), name: settings.name(), join: ctx.join?.code ?? null }))
  handle('liveshare:share', async (ctx) => {
    const code = newCode(randomInt)
    await open(ctx, code, 'host')
    return code
  })
  handle('liveshare:open', (ctx, code: string) => open(ctx, code, 'guest'))
  handle('liveshare:join', (ctx, typed: string) => {
    server()
    const code = typed.trim().toUpperCase()
    if (!CODE.test(code)) throw new Error('A LiveShare code is 8 letters and digits.')
    createWindow(null, false, { code })
  })
  handle('liveshare:stop', stop)
  // A guest may only reach what is really inside the folder: no link leads out, and .git is closed.
  handle('liveshare:check', (ctx, path: string) => {
    if (!ctx.root) throw new Error('No folder is open.')
    agentPath(ctx.root, path)
  })
  ipcMain.on('liveshare:send', (e, message: unknown) => links.get(contextFor(e.sender))?.send(message))
}
