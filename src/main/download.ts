import { createHash } from 'node:crypto'
import { net } from 'electron'

/** Downloads a file into memory. With `sha256`, anything but exactly that file is refused. */
export async function download(url: string, maxBytes: number, sha256?: string): Promise<Buffer> {
  if (!url.startsWith('https://')) throw new Error('Only https downloads are allowed.')
  const response = await net.fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(120_000) })
  if (!response.ok || !response.body) throw new Error(`The download failed: the server answered with ${response.status}.`)
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > maxBytes) throw new Error('The download is too large.')
    chunks.push(chunk)
  }
  const bytes = Buffer.concat(chunks)
  if (sha256 && createHash('sha256').update(bytes).digest('hex') !== sha256.toLowerCase()) {
    throw new Error('The download is damaged, or is not the file that was published.')
  }
  return bytes
}
