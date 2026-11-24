import { ipcMain, net, safeStorage } from 'electron'
import { baseUrl, PROVIDERS, provider, type ProviderId, safeHeaders, targetUrl } from '../shared/ai'
import type { AiRequest } from '../shared/api'
import { currentSettings, handle } from './ipc'
import { store } from './notes'
import { allWindows, contextFor, send, type WindowContext } from './windows'

const running = new Map<string, AbortController>()
// A window may only stop its own requests.
const nameOf = (ctx: WindowContext, id: string) => `${ctx.win.webContents.id}/${id}`

function keyFor(id: ProviderId): string {
  const { name } = provider(id)
  const secret = store().key(id)
  if (!secret) throw new Error(`Add a key for ${name} first.`)
  try {
    return safeStorage.decryptString(Buffer.from(secret))
  } catch {
    // For example a profile copied from another computer.
    throw new Error('The saved key cannot be read. Paste it again.')
  }
}

/** Sends a request with the key, which the page never sees, and streams the answer to the window. */
async function forward(ctx: WindowContext, req: AiRequest) {
  const { keyHeader } = provider(req.provider)
  const url = targetUrl(baseUrl(req.provider, currentSettings()['ai.ollama.url']), req.url)
  const headers = safeHeaders(req.headers)
  if (keyHeader) headers[keyHeader.name] = keyHeader.prefix + keyFor(req.provider)

  const name = nameOf(ctx, req.id)
  const controller = new AbortController()
  const abort = () => controller.abort()
  const done = () => {
    running.delete(name)
    ctx.disposers = ctx.disposers.filter((d) => d !== abort)
  }
  running.set(name, controller)
  ctx.disposers.push(abort)
  let response: Response
  try {
    response = await net.fetch(url.href, {
      method: req.method,
      headers,
      body: req.body,
      // A redirect would take the key to another address.
      redirect: 'error',
      credentials: 'omit',
      signal: controller.signal
    })
  } catch (e) {
    done()
    throw new Error(`Could not reach ${provider(req.provider).name}. ${(e as Error).message}`)
  }
  const body = async () => {
    if (response.body) for await (const chunk of response.body) send(ctx, 'ai:chunk', req.id, chunk)
  }
  body()
    .then(
      () => send(ctx, 'ai:chunk', req.id, null),
      (e: Error) => send(ctx, 'ai:chunk', req.id, null, e.message)
    )
    .finally(done)
  return { status: response.status, headers: Object.fromEntries(response.headers) }
}

export function registerAiIpc(): void {
  handle('ai:providers', () => PROVIDERS.map(({ id, keyHeader }) => ({ id, ready: !keyHeader || !!store().key(id) })))
  handle('ai:setKey', (_ctx, id: ProviderId, key: string | null) => {
    const text = key?.trim()
    // It goes into a header, whose errors would show it.
    if (text && /[^\x21-\x7e]/.test(text)) throw new Error('This is not a key: it has spaces, line breaks or special characters.')
    if (text && !safeStorage.isEncryptionAvailable()) throw new Error('Keys cannot be encrypted on this computer.')
    store().setKey(provider(id).id, text ? safeStorage.encryptString(text) : null)
    allWindows().forEach((w) => send(w, 'ai:keys'))
  })
  handle('ai:fetch', forward)
  ipcMain.on('ai:abort', (e, id: string) => running.get(nameOf(contextFor(e.sender), id))?.abort())
}
