import { createHash } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { strToU8, zipSync } from 'fflate'

export interface FakeExtension {
  manifest: { publisher: string; name: string; version: string; displayName?: string; description?: string; [key: string]: unknown }
  files?: Record<string, string>
}

export const vsix = ({ manifest, files = {} }: FakeExtension): Uint8Array =>
  zipSync(
    Object.fromEntries(
      Object.entries({ 'package.json': JSON.stringify(manifest), ...files }).map(([path, text]) => [`extension/${path}`, strToU8(text)])
    )
  )

/** Speaks like Open VSX. `answers` replaces what a path gives. */
export async function fakeOpenVsx(...extensions: FakeExtension[]) {
  const requests: string[] = []
  const answers: Record<string, (res: ServerResponse) => void> = {}
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x')
    requests.push(req.url!)
    const { pathname } = url
    const own = answers[pathname]
    if (own) return own(res)
    const json = (value: unknown) => res.setHeader('content-type', 'application/json').end(JSON.stringify(value))
    const entry = ({ manifest: m }: FakeExtension) => ({
      namespace: m.publisher, name: m.name, version: m.version, displayName: m.displayName, description: m.description, downloadCount: 12345,
      files: Object.fromEntries(['download', 'sha256', 'manifest'].map((f) => [f, `http://${req.headers.host}/${f}/${m.publisher}/${m.name}`]))
    })
    if (pathname === '/api/-/search') {
      const query = url.searchParams.get('query')!.toLowerCase()
      return json({ extensions: extensions.filter((e) => JSON.stringify(e.manifest).toLowerCase().includes(query)).map(entry) })
    }
    const [, kind, publisher, name] = pathname.split('/')
    const ext = extensions.find((e) => e.manifest.publisher.toLowerCase() === publisher?.toLowerCase() && e.manifest.name.toLowerCase() === name?.toLowerCase())
    if (!ext) return res.writeHead(404).end()
    if (kind === 'api') return json(entry(ext))
    if (kind === 'manifest') return json(ext.manifest)
    const bytes = vsix(ext)
    if (kind === 'sha256') return res.end(createHash('sha256').update(bytes).digest('hex'))
    return res.end(bytes)
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url,
    env: { MEICODE_OPENVSX: url },
    extensions,
    answers,
    requests,
    close: () => {
      server.closeAllConnections()
      server.close()
    }
  }
}
