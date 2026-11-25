import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app, dialog, net } from 'electron'
import type { Installed } from '../shared/api'
import { parseJsonc } from '../shared/jsonc'
import { type Manifest, readManifest, safePath } from '../shared/manifest'
import { handle } from './ipc'
import { store } from './notes'
import { OpenVsx, UNKNOWN } from './openvsx'
import { agentPath } from './paths'
import type { Store } from './store'
import { unpack } from './vsix'
import { allWindows, send } from './windows'

const MAX_TEXT = 10_000_000
const MAX_PICTURE = 1_000_000
const MAX_PACKAGE = 100_000_000
const PICTURES: Record<string, string> = { svg: 'svg+xml', png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp' }

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const folderOf = (m: { id: string; version: string }) => `${m.id}-${m.version}`.toLowerCase()
const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0
/** What cannot be removed is hidden and does no harm. */
const remove = (path: string) => rm(path, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})

/** The extensions on this computer. Only data: nothing of theirs ever runs. */
export class Extensions {
  private queue: Promise<unknown> = Promise.resolve()
  /** By folder: a version's manifest does not change. */
  private known = new Map<string, Manifest>()

  constructor(
    private dir: string,
    private store: Pick<Store, 'disabled' | 'setDisabled'>,
    private vsx: Pick<OpenVsx, 'download' | 'latest'>,
    private off = false
  ) {}

  list(): Installed[] {
    if (this.off) throw new Error('Extensions are off: meicode was started with --no-extensions.')
    const disabled = this.store.disabled()
    const found = new Map<string, Manifest>()
    for (const folder of this.folders()) {
      const m = this.manifest(folder)
      const other = found.get(m.id.toLowerCase())
      // A crash can leave the version before.
      if (!other || newer(m.version, other.version)) found.set(m.id.toLowerCase(), m)
    }
    return [...found.values()].map((m) => ({ ...m, enabled: !disabled.includes(m.id.toLowerCase()) }))
  }

  install(id: string): Promise<void> {
    return this.next(async () => this.put(await this.vsx.download(id), id))
  }

  /** A package from a file. */
  add(bytes: Uint8Array): Promise<void> {
    return this.next(() => this.put(bytes))
  }

  uninstall(id: string): Promise<void> {
    return this.next(async () => {
      this.find(id)
      for (const folder of this.foldersOf(id)) await this.discard(folder)
      this.store.setDisabled(id, false)
    })
  }

  setEnabled(id: string, on: boolean): void {
    this.store.setDisabled(this.find(id).id, !on)
  }

  /** Newer versions by id. */
  async updates(): Promise<Record<string, string>> {
    const installed = this.list().filter((m) => m.version)
    const latest = await Promise.all(
      installed.map((m) =>
        this.vsx.latest(m.id).catch((e: Error) => {
          // Came from a file, or was taken down.
          if (e.message === UNKNOWN) return m.version
          throw e
        })
      )
    )
    return Object.fromEntries(installed.flatMap((m, i) => (newer(latest[i]!, m.version) ? [[m.id, latest[i]!]] : [])))
  }

  file(id: string, path: string): string {
    return this.read(id, path, MAX_TEXT).toString('utf8')
  }

  picture(id: string, path: string): string {
    const type = PICTURES[/\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? '']
    if (!type) throw new Error(`${path} is not a picture.`)
    return `data:image/${type};base64,${this.read(id, path, MAX_PICTURE).toString('base64')}`
  }

  private read(id: string, path: string, max: number): Buffer {
    const safe = safePath(path)
    if (!safe) throw new Error(`${path} is not a file of ${id}.`)
    const abs = agentPath(join(this.dir, folderOf(this.find(id))), safe)
    if (statSync(abs).size > max) throw new Error(`${path} is too large.`)
    return readFileSync(abs)
  }

  private find(id: string): Installed {
    const found = this.list().find((m) => same(m.id, String(id)))
    if (!found) throw new Error(`${id} is not installed.`)
    return found
  }

  private folders(): string[] {
    try {
      return readdirSync(this.dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name)
    } catch {
      return []
    }
  }

  private foldersOf(id: string): string[] {
    return this.folders().filter((folder) => same(this.manifest(folder).id, id))
  }

  private manifest(folder: string): Manifest {
    const known = this.known.get(folder)
    if (known) return known
    const json = (name: string) => parseJsonc(readFileSync(join(this.dir, folder, name), 'utf8'))
    try {
      let nls: unknown
      try {
        nls = json('package.nls.json')
      } catch {
        // Most have none.
      }
      const m = readManifest(json('package.json'), nls)
      if (folderOf(m) === folder.toLowerCase()) {
        this.known.set(folder, m)
        return m
      }
    } catch {
      // Said below.
    }
    const uses = { themes: [], iconThemes: [], snippets: [], grammars: [], languages: [] }
    return { id: folder, version: '', name: folder, description: '', uses, loaded: [], ignored: ['It is damaged.'] }
  }

  /** One after the other, so two never write the same folder. */
  private next(run: () => Promise<void>): Promise<void> {
    const done = this.queue.then(() => {
      this.list()
      return run()
    })
    this.queue = done.catch(() => {})
    return done
  }

  private async put(bytes: Uint8Array, expected?: string): Promise<void> {
    const { manifest, files } = unpack(bytes)
    if (manifest.loaded.length === 0) throw new Error('meicode can use nothing of this extension.')
    if (expected && !same(manifest.id, expected)) throw new Error(`This package is ${manifest.id}, not ${expected}.`)
    const target = folderOf(manifest)
    const fresh = join(this.dir, `.new-${randomUUID()}`)
    const old = join(this.dir, `.old-${randomUUID()}`)
    try {
      for (const [path, data] of files) {
        await mkdir(dirname(join(fresh, path)), { recursive: true })
        await writeFile(join(fresh, path), data)
      }
      const replaced = this.folders().some((f) => same(f, target))
      if (replaced) await rename(join(this.dir, target), old)
      try {
        await rename(fresh, join(this.dir, target))
      } catch (e) {
        if (replaced) await rename(old, join(this.dir, target))
        throw e
      }
    } finally {
      this.known.clear()
      await remove(fresh)
      await remove(old)
    }
    // One that is still open somewhere stays, and the newer one counts.
    for (const folder of this.foldersOf(manifest.id)) if (!same(folder, target)) await this.discard(folder).catch(() => {})
  }

  /** Renamed first: either all of it is gone or nothing. */
  private async discard(folder: string): Promise<void> {
    const old = join(this.dir, `.old-${randomUUID()}`)
    await rename(join(this.dir, folder), old)
    this.known.clear()
    await remove(old)
  }
}

export function registerExtensionsIpc(): void {
  // Only tests have their own.
  const base = (process.env['MEICODE_E2E'] && process.env['MEICODE_OPENVSX']) || 'https://open-vsx.org'
  const vsx = new OpenVsx((url, init) => net.fetch(url as string, init), base)
  let opened: Extensions | undefined
  const extensions = () =>
    (opened ??= new Extensions(join(app.getPath('userData'), 'extensions'), store(), vsx, process.argv.includes('--no-extensions')))

  handle('extensions:list', () => extensions().list())
  handle('extensions:search', (_ctx, text: string) => vsx.search(text))
  handle('extensions:detail', (_ctx, id: string) => vsx.detail(id))
  handle('extensions:updates', () => extensions().updates())
  handle('extensions:file', (_ctx, id: string, path: string) => extensions().file(id, path))
  handle('extensions:picture', (_ctx, id: string, path: string) => extensions().picture(id, path))

  const handleChange = (channel: string, fn: Parameters<typeof handle>[1]) =>
    handle(channel, async (ctx, ...args) => {
      try {
        await fn(ctx, ...args)
      } finally {
        allWindows().forEach((w) => send(w, 'extensions:change'))
      }
    })
  handleChange('extensions:install', (_ctx, id: string) => extensions().install(id))
  handleChange('extensions:uninstall', (_ctx, id: string) => extensions().uninstall(id))
  handleChange('extensions:setEnabled', (_ctx, id: string, on: boolean) => extensions().setEnabled(id, on))
  handleChange('extensions:installFile', async (ctx) => {
    const { filePaths } = await dialog.showOpenDialog(ctx.win, {
      properties: ['openFile'],
      filters: [{ name: 'Extensions', extensions: ['vsix'] }]
    })
    const [file] = filePaths
    if (!file) return
    if ((await stat(file)).size > MAX_PACKAGE) throw new Error('This package is too large.')
    await extensions().add(await readFile(file))
  })
}
