import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { mediaType } from '../shared/media'

const SCHEME = 'meicode-media'
/** The page only gets addresses of files that were asked for through IPC, which checks the folder. */
const files = new Map<string, string>()
const ids = new Map<string, string>()

/** Must run before the app is ready. */
export const allowMedia = (): void =>
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, stream: true } }])

/** An address for <img> and <video>. It changes when the file does. */
export async function mediaUrl(abs: string): Promise<string> {
  if (!mediaType(abs)) throw new Error('not an image or a video')
  const { mtimeMs, size } = await stat(abs)
  const id = ids.get(abs) ?? randomUUID()
  ids.set(abs, id)
  files.set(id, abs)
  return `${SCHEME}://file/${id}?v=${mtimeMs}-${size}`
}

/** The bytes a Range header asks for, both ends included. Null without one, or with one that is not understood; 'none' if it is past the end. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | 'none' | null {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header ?? '') ?? []
  if (from === undefined || (!from && !to)) return null
  const start = from ? Number(from) : Math.max(0, size - Number(to))
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1
  return start > end ? 'none' : { start, end }
}

async function answer(request: Request): Promise<Response> {
  const abs = files.get(new URL(request.url).pathname.slice(1))
  const info = abs && (await stat(abs).catch(() => null))
  if (!abs || !info || !info.isFile()) return new Response(null, { status: 404 })
  const { size } = info
  const range = parseRange(request.headers.get('range'), size)
  if (range === 'none') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  const { start, end } = range ?? { start: 0, end: size - 1 }
  const headers: Record<string, string> = { 'Content-Type': mediaType(abs)!, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes' }
  // Without this, a video could only be watched from its start.
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  const body = size > 0 ? (Readable.toWeb(createReadStream(abs, { start, end })) as unknown as BodyInit) : null
  return new Response(body, { status: range ? 206 : 200, headers })
}

export const serveMedia = (): void => protocol.handle(SCHEME, answer)
