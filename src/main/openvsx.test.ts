import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { OpenVsx } from './openvsx'

const BASE = 'https://vsx.test'
const bytes = new TextEncoder().encode('package')
const sha = createHash('sha256').update(bytes).digest('hex')
const json = (value: unknown) => new Response(JSON.stringify(value))

const DETAIL = {
  namespace: 'me', name: 'thing', displayName: 'Thing', description: 'D', version: '1.2.0', downloadCount: 5,
  files: { download: `${BASE}/f.vsix`, sha256: `${BASE}/f.sha256`, manifest: `${BASE}/package.json` }
}
const MANIFEST = { publisher: 'me', name: 'thing', version: '1.2.0', contributes: { themes: [{ label: 'T', path: 't.json' }] } }
const PAGES: Record<string, () => Response> = {
  '/api/me/thing': () => json(DETAIL),
  '/f.vsix': () => new Response(bytes),
  '/f.sha256': () => new Response(`${sha.toUpperCase()}  f.vsix\n`),
  '/package.json': () => json(MANIFEST)
}

function vsx(pages: Record<string, () => Response | Promise<Response>> = {}, ms?: number) {
  const asked: string[] = []
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const { pathname, search } = new URL(String(url))
    asked.push(pathname + search)
    init?.signal?.throwIfAborted()
    const page = { ...PAGES, ...pages }[pathname]
    const answer = Promise.resolve(page ? page() : new Response('no', { status: 404 }))
    return Promise.race([
      answer,
      new Promise<never>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    ])
  }
  return { vsx: new OpenVsx(fetch as typeof globalThis.fetch, BASE, ms), asked }
}

test('searching', async () => {
  const extensions = [
    DETAIL, { ...DETAIL, name: undefined }, { ...DETAIL, files: {} }, { ...DETAIL, namespace: '../x' }, null, { ...DETAIL, version: '../1' },
    { ...DETAIL, name: 'plain', displayName: undefined, description: 4, downloadCount: 'x' }
  ]
  const { vsx: v, asked } = vsx({ '/api/-/search': () => json({ extensions }) })
  expect(await v.search('a & b?')).toEqual([
    { id: 'me.thing', name: 'Thing', description: 'D', version: '1.2.0', downloads: 5 },
    { id: 'me.plain', name: 'plain', description: '', version: '1.2.0', downloads: 0 }
  ])
  expect(asked).toEqual(['/api/-/search?query=a%20%26%20b%3F&size=50&sortBy=relevance'])
  expect(await vsx({ '/api/-/search': () => json({ extensions: 'x' }) }).vsx.search('a')).toEqual([])
})

test('looking at one, and its version', async () => {
  const { vsx: v } = vsx()
  expect(await v.detail('Me.Thing'.toLowerCase())).toMatchObject({ found: { id: 'me.thing', version: '1.2.0' }, manifest: { loaded: ['1 color theme: T'] } })
  expect(await v.latest('me.thing')).toBe('1.2.0')
})

test('downloading checks the hash', async () => {
  expect(await vsx().vsx.download('me.thing')).toEqual(bytes)
  const fails = (pages: Record<string, () => Response>) => expect(vsx(pages).vsx.download('me.thing')).rejects
  await fails({ '/f.vsix': () => new Response('other') }).toThrow('The download from Open VSX is damaged. Nothing was installed.')
  await fails({ '/f.sha256': () => new Response('') }).toThrow('Open VSX gave an answer that cannot be used.')
  await fails({ '/f.sha256': () => new Response('<html>') }).toThrow('Open VSX gave an answer that cannot be used.')
  await fails({ '/api/me/thing': () => json({ ...DETAIL, files: { download: DETAIL.files.download } }) }).toThrow('cannot be used')
})

test('only files of Open VSX itself are asked for', async () => {
  for (const url of ['file:///C:/x', 'http://vsx.test/f.vsix', 'https://evil.test/f.vsix', 'https://vsx.test.evil/f', '/f.vsix', 7]) {
    const { vsx: v, asked } = vsx({ '/api/me/thing': () => json({ ...DETAIL, files: { ...DETAIL.files, download: url } }) })
    await expect(v.download('me.thing'), String(url)).rejects.toThrow('cannot be used')
    expect(asked).not.toContain('/f.vsix')
  }
})

test('a name that is none is not asked for', async () => {
  for (const id of ['', 'x', 'a/b.c', '../x.y', 'a.b.c', 'a.b?c', 'a b.c']) {
    const { vsx: v, asked } = vsx()
    await expect(v.download(id)).rejects.toThrow('Not an extension.')
    await expect(v.detail(id)).rejects.toThrow('Not an extension.')
    expect(asked).toEqual([])
  }
})

test('a body without end is cut', async () => {
  let sent = 0
  const endless = () =>
    new Response(new ReadableStream({ pull: (c) => void (c.enqueue(new Uint8Array(10_000_000)), (sent += 10)) }))
  await expect(vsx({ '/f.vsix': endless }).vsx.download('me.thing')).rejects.toThrow('too large')
  expect(sent).toBeLessThan(150)
  sent = 0
  await expect(vsx({ '/api/-/search': endless }).vsx.search('a')).rejects.toThrow('too large')
  expect(sent).toBeLessThan(150)
})

test('what goes wrong is said', async () => {
  const said = (page: () => Response | Promise<Response>, ms?: number) => expect(vsx({ '/api/me/thing': page }, ms).vsx.latest('me.thing')).rejects
  await said(() => new Response('', { status: 404 })).toThrow('Open VSX does not have it.')
  await said(() => new Response('', { status: 429 })).toThrow('Open VSX is busy. Try again in a minute.')
  await said(() => new Response('', { status: 503 })).toThrow('Open VSX answered with error 503.')
  await said(() => new Response('<html>')).toThrow('Open VSX gave an answer that cannot be used.')
  await said(() => json(null)).toThrow('Open VSX gave an answer that cannot be used.')
  await said(() => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED'))).toThrow('Could not reach Open VSX. net::ERR_INTERNET_DISCONNECTED')
  await said(() => new Promise(() => {}), 50).toThrow('Open VSX did not answer in time.')
  await said(() => new Response(new ReadableStream({ start: (c) => c.enqueue(bytes) })), 50).toThrow('Open VSX did not answer in time.')
})
