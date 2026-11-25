import { createHash } from 'node:crypto'
import type { Found } from '../shared/api'
import { isExtensionId, isVersion, type Manifest, readManifest } from '../shared/manifest'

const MAX_PACKAGE = 100_000_000
const MAX_ANSWER = 20_000_000
export const UNKNOWN = 'Open VSX does not have it.'
const UNUSABLE = 'Open VSX gave an answer that cannot be used.'

/** An error that says all there is to say. */
class Said extends Error {}

interface Entry {
  namespace: string
  name: string
  displayName?: unknown
  description?: unknown
  version: string
  downloadCount?: unknown
  files: Record<string, unknown>
}

function isEntry(e: unknown): e is Entry {
  if (!e || typeof e !== 'object') return false
  const { namespace, name, version, files } = e as Partial<Entry>
  if (typeof namespace !== 'string' || typeof name !== 'string') return false
  return isExtensionId(`${namespace}.${name}`) && isVersion(version) && typeof files?.['download'] === 'string'
}

const found = (e: Entry): Found => ({
  id: `${e.namespace}.${e.name}`,
  name: typeof e.displayName === 'string' && e.displayName ? e.displayName.slice(0, 200) : e.name,
  description: typeof e.description === 'string' ? e.description.slice(0, 1000) : '',
  version: e.version,
  downloads: typeof e.downloadCount === 'number' ? e.downloadCount : 0
})

/** The only source of extensions. It learns the search text and what is installed from it, nothing else. */
export class OpenVsx {
  constructor(
    private fetch: typeof globalThis.fetch,
    private base: string,
    private ms = 30_000 // without an answer, or more of it
  ) {}

  async search(text: string): Promise<Found[]> {
    const answer = await this.json(`${this.base}/api/-/search?query=${encodeURIComponent(text)}&size=50&sortBy=relevance`)
    const { extensions } = answer as { extensions?: unknown }
    return Array.isArray(extensions) ? extensions.filter(isEntry).map(found) : []
  }

  async detail(id: string): Promise<{ found: Found; manifest: Manifest }> {
    const entry = await this.entry(id)
    return { found: found(entry), manifest: readManifest(await this.json(this.file(entry, 'manifest'))) }
  }

  async latest(id: string): Promise<string> {
    return (await this.entry(id)).version
  }

  async download(id: string): Promise<Uint8Array> {
    const entry = await this.entry(id)
    const [url, hashUrl] = [this.file(entry, 'download'), this.file(entry, 'sha256')]
    const hash = /^[0-9a-f]{64}(?=\s|$)/i.exec(new TextDecoder().decode(await this.get(hashUrl, 1000)))?.[0]
    if (!hash) throw new Error(UNUSABLE)
    const bytes = await this.get(url, MAX_PACKAGE)
    if (createHash('sha256').update(bytes).digest('hex') !== hash.toLowerCase()) {
      throw new Error('The download from Open VSX is damaged. Nothing was installed.')
    }
    return bytes
  }

  private async entry(id: string): Promise<Entry> {
    if (!isExtensionId(id)) throw new Error('Not an extension.')
    const entry = await this.json(`${this.base}/api/${id.replace('.', '/')}`)
    if (!isEntry(entry)) throw new Error(UNUSABLE)
    return entry
  }

  /** Its own files only; where it redirects to does not matter, as the hash is its own too. */
  private file(entry: Entry, name: string): string {
    const url = entry.files[name]
    if (typeof url !== 'string' || !URL.canParse(url) || new URL(url).origin !== new URL(this.base).origin) throw new Error(UNUSABLE)
    return url
  }

  private async json(url: string): Promise<object> {
    const bytes = await this.get(url, MAX_ANSWER)
    try {
      const value: unknown = JSON.parse(new TextDecoder().decode(bytes))
      if (value && typeof value === 'object') return value
    } catch {
      // Said below.
    }
    throw new Error(UNUSABLE)
  }

  private async get(url: string, max: number): Promise<Uint8Array> {
    const stop = new AbortController()
    let late = false
    let timer: NodeJS.Timeout | undefined
    const wait = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        late = true
        stop.abort()
      }, this.ms)
    }
    wait()
    try {
      const response = await this.fetch(url, { signal: stop.signal, credentials: 'omit' })
      if (response.status === 404) throw new Said(UNKNOWN)
      if (response.status === 429) throw new Said('Open VSX is busy. Try again in a minute.')
      if (!response.ok) throw new Said(`Open VSX answered with error ${response.status}.`)
      const reader = response.body?.getReader()
      stop.signal.addEventListener('abort', () => void reader?.cancel().catch(() => {}))
      const chunks: Uint8Array[] = []
      let size = 0
      for (let part = await reader?.read(); part && !part.done; part = await reader!.read()) {
        wait()
        chunks.push(part.value)
        size += part.value.length
        if (size > max) throw new Said('The answer of Open VSX is too large.')
      }
      // A cancelled body just ends.
      if (late) throw new Error()
      return new Uint8Array(Buffer.concat(chunks, size))
    } catch (e) {
      stop.abort()
      if (e instanceof Said) throw new Error(e.message)
      throw new Error(late ? 'Open VSX did not answer in time.' : `Could not reach Open VSX. ${(e as Error).message}`)
    } finally {
      clearTimeout(timer)
    }
  }
}
