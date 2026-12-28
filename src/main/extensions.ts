import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { app, net } from 'electron'
import type { Extension, FoundExtension } from '../shared/api'
import { parseJsonc } from '../shared/jsonc'
import { download } from './download'
import { handle } from './ipc'
import { resolveInWorkspace } from './paths'
import { unzipTo } from './unzip'
import { allWindows, send } from './windows'

const REGISTRY = 'https://open-vsx.org/'
const MAX_PACKAGE = 60 * 1024 * 1024
const MAX_UNPACKED = 200 * 1024 * 1024
const MAX_TEXT = 20 * 1024 * 1024
const MAX_IMAGE = 512 * 1024
const IMAGES: Record<string, string> = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

const home = () => join(app.getPath('userData'), 'extensions')
type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : [])
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])

/** publisher.name, safe as the name of a folder. */
function checkId(id: unknown): string {
  if (typeof id !== 'string' || !/^[a-z0-9][\w-]*\.[a-z0-9][\w.-]*(?<!\.)$/i.test(id)) throw new Error('That is no extension.')
  return id.toLowerCase()
}

/** Only what can be read is kept: an extension's own program never reaches the disk. */
export function keep(name: string): string | null {
  const path = /^extension\/(.+)$/i.exec(name)?.[1]
  if (!path || /(^|\/)node_modules\//i.test(path)) return null
  const file = posix.basename(path)
  return /\.(json|jsonc|json5|code-snippets|tmlanguage|tmtheme|plist|svg|png|jpe?g|gif|webp|txt|md)$/i.test(file) || /^(license|notice|copying)/i.test(file) && !/\.[cm]?[jt]sx?$/i.test(file)
    ? path
    : null
}

/** What meicode can use of an extension. Paths are relative to its folder. */
export function describe(manifest: unknown, nls: unknown): Extension | null {
  if (!isObject(manifest)) return null
  const words = isObject(nls) ? nls : {}
  const say = (v: unknown): string =>
    text(v).replace(/^%(.+)%$/, (all, key: string) => {
      const word = words[key]
      return text(isObject(word) ? word['message'] : word) || all
    })
  const contributes = isObject(manifest['contributes']) ? manifest['contributes'] : {}
  const list = (key: string) => objects(contributes[key])
  // As written, './themes/a.json'; one that leads out of the folder is refused when it is read.
  const path = (v: unknown) => posix.normalize(text(v).replaceAll('\\', '/'))
  const used = ['themes', 'iconThemes', 'snippets', 'grammars', 'languages']
  return {
    id: `${text(manifest['publisher'])}.${text(manifest['name'])}`.toLowerCase(),
    name: say(manifest['displayName']) || text(manifest['name']),
    version: text(manifest['version']),
    description: say(manifest['description']),
    icon: manifest['icon'] ? path(manifest['icon']) : null,
    themes: list('themes').filter((t) => t['path']).map((t) => ({ label: say(t['label']) || text(t['id']) || path(t['path']), path: path(t['path']), light: /^(vs|hc-light)$/.test(text(t['uiTheme'])) })),
    iconThemes: list('iconThemes').filter((t) => t['path']).map((t) => ({ label: say(t['label']) || text(t['id']), path: path(t['path']) })),
    snippets: list('snippets').filter((s) => s['path']).map((s) => ({ language: text(s['language']), path: path(s['path']) })),
    grammars: list('grammars').filter((g) => g['path'] && g['scopeName']).map((g) => ({
      language: text(g['language']) || null, scopeName: text(g['scopeName']), path: path(g['path']), injectTo: strings(g['injectTo'])
    })),
    languages: list('languages').filter((l) => l['id']).map((l) => ({
      id: text(l['id']),
      extensions: strings(l['extensions']),
      filenames: strings(l['filenames']),
      configuration: l['configuration'] ? path(l['configuration']) : null
    })),
    ignored: !!manifest['main'] || !!manifest['browser'] || Object.keys(contributes).some((key) => !used.includes(key))
  }
}

const isUseful = (e: Extension) => [e.themes, e.iconThemes, e.snippets, e.grammars, e.languages].some((l) => l.length > 0)

async function readExtension(dir: string): Promise<Extension | null> {
  const json = async (name: string) => parseJsonc(await readFile(join(dir, name), 'utf8'))
  try {
    return describe(await json('package.json'), await json('package.nls.json').catch(() => null))
  } catch {
    return null
  }
}

export async function installed(): Promise<Extension[]> {
  const names = await readdir(home()).catch(() => [])
  const found = await Promise.all(names.filter((n) => !n.startsWith('.')).map(async (n) => ({ n, e: await readExtension(join(home(), n)) })))
  return found.flatMap(({ n, e }) => (e && e.id === n ? [e] : [])).sort((a, b) => a.name.localeCompare(b.name))
}

async function ask(path: string): Promise<Json> {
  const response = await net.fetch(REGISTRY + path, { credentials: 'omit', signal: AbortSignal.timeout(20_000) })
  if (response.status === 404) throw new Error('Open VSX does not have it.')
  if (!response.ok) throw new Error(`Open VSX answered with ${response.status}.`)
  const json: unknown = await response.json()
  if (!isObject(json)) throw new Error('Open VSX sent something unexpected.')
  return json
}

async function search(query: string, category: string): Promise<FoundExtension[]> {
  const params = new URLSearchParams({ size: '30', ...(query ? { query } : { sortBy: 'downloadCount' }), ...(category && { category }) })
  return objects((await ask(`api/-/search?${params}`))['extensions']).map((e) => ({
    id: `${text(e['namespace'])}.${text(e['name'])}`.toLowerCase(),
    name: text(e['displayName']) || text(e['name']),
    publisher: text(e['namespace']),
    version: text(e['version']),
    description: text(e['description']),
    downloads: Number(e['downloadCount']) || 0,
    icon: (isObject(e['files']) && text(e['files']['icon'])) || null
  }))
}

async function install(wanted: string): Promise<Extension> {
  const id = checkId(wanted)
  const dot = id.indexOf('.')
  const { files } = await ask(`api/${id.slice(0, dot)}/${id.slice(dot + 1)}`)
  const url = isObject(files) ? text(files['download']) : ''
  const sumUrl = isObject(files) ? text(files['sha256']) : ''
  if (!url.startsWith(REGISTRY)) throw new Error('Open VSX offers no download for it.')
  const sum = sumUrl.startsWith(REGISTRY) ? /^[0-9a-f]{64}/i.exec((await download(sumUrl, 4096)).toString().trim())?.[0] : undefined
  const zip = await download(url, MAX_PACKAGE, sum)
  const fresh = join(home(), `.new-${randomUUID()}`)
  try {
    await mkdir(fresh, { recursive: true })
    await unzipTo(fresh, zip, keep, MAX_UNPACKED)
    const extension = await readExtension(fresh)
    if (extension?.id !== id) throw new Error('The package is damaged, or belongs to another extension.')
    if (!isUseful(extension)) throw new Error('It is a program for VS Code. Meicode only uses themes, icons, snippets and languages.')
    await rm(join(home(), id), { recursive: true, force: true })
    await rename(fresh, join(home(), id))
    return extension
  } finally {
    await rm(fresh, { recursive: true, force: true })
  }
}

/** A file inside an installed extension. */
function fileOf(id: string, path: string): string {
  const dir = join(home(), checkId(id))
  if (!existsSync(dir)) throw new Error('The extension is not installed.')
  return resolveInWorkspace(dir, path)
}

const imageType = (path: string): string | undefined => IMAGES[posix.extname(path).slice(1).toLowerCase()]
const dataUrl = (type: string, bytes: Buffer) => `data:${type};base64,${bytes.toString('base64')}`

/** A logo on Open VSX. The page itself may load nothing from the internet. */
async function icon(url: string): Promise<string | null> {
  const type = url.startsWith(REGISTRY) && imageType(new URL(url).pathname)
  if (!type) return null
  return download(url, MAX_IMAGE).then((bytes) => dataUrl(type, bytes), () => null)
}

async function image(id: string, path: string): Promise<string | null> {
  const type = imageType(path)
  if (!type) return null
  try {
    const abs = fileOf(id, path)
    if ((await stat(abs)).size > MAX_IMAGE) return null
    return dataUrl(type, await readFile(abs))
  } catch {
    return null
  }
}

export function registerExtensionsIpc(): void {
  // One at a time: two windows may want the same one.
  let queue: Promise<unknown> = Promise.resolve()
  const change = <T>(run: () => Promise<T>): Promise<T> => {
    const result = queue.then(run)
    queue = result.catch(() => {})
    return result.finally(() => allWindows().forEach((w) => send(w, 'extensions:change')))
  }
  handle('extensions:list', () => installed())
  handle('extensions:search', (_ctx, query: string, category: string) => search(query, category))
  handle('extensions:install', (_ctx, id: string) => change(() => install(id)))
  handle('extensions:remove', (_ctx, id: string) => change(() => rm(join(home(), checkId(id)), { recursive: true, force: true })))
  handle('extensions:read', async (_ctx, id: string, path: string) => {
    const abs = fileOf(id, path)
    if ((await stat(abs)).size > MAX_TEXT) throw new Error('It is too large.')
    return readFile(abs, 'utf8')
  })
  handle('extensions:icon', (_ctx, url: string) => icon(url))
  handle('extensions:images', async (_ctx, id: string, paths: string[]) => Object.fromEntries(await Promise.all(paths.map(async (p) => [p, await image(id, p)] as const))))
}
