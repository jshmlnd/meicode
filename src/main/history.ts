import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { app } from 'electron'
import type { Version } from '../shared/api'
import * as files from './fs'
import { handle, rootOf } from './ipc'
import { store } from './notes'
import { log } from './output'
import { realPath, resolveInWorkspace, toRel } from './paths'
import type { Store } from './store'
import { allWindows, send, type WindowContext } from './windows'
import { noteSave } from './workflow'

const DAY = 86_400_000
export const MAX_FILE = 10_000_000
const MAX_LIST = 500
const MAX_GONE = 200
/** So much more, and it cleans up. */
const CLEAN_AFTER = { rows: 200, bytes: 50_000_000 }

const HASH = /^[0-9a-f]{64}$/
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/** What files were like at every save. Contents are files named by their hash, each there once. */
export class History {
  private since = { rows: 0, bytes: 0 }
  private timer: NodeJS.Timeout | undefined
  private now: () => number

  constructor(private o: { dir: string; store: Store; now?: () => number; days?: number; bytes?: number }) {
    this.now = o.now ?? Date.now
  }

  /** Keeps the file as it is on disk. False if there is nothing new to keep. */
  async keep(abs: string, source: Version['source']): Promise<boolean> {
    const found = await stat(abs).catch(() => null)
    if (!found?.isFile() || found.size > MAX_FILE) return false
    const bytes = await readFile(abs)
    const hash = sha256(bytes)
    const path = realPath(abs)
    const { store } = this.o
    const added = store.transaction(() => {
      const [newest] = store.rows<{ hash: string }>('SELECT hash FROM history WHERE path = ? ORDER BY id DESC LIMIT 1', path)
      if (newest?.hash === hash) return false
      this.put(hash, bytes)
      const sql = 'INSERT INTO history (path, time, hash, size, source) VALUES (?, ?, ?, ?, ?)'
      store.rows(sql, path, this.now(), hash, bytes.length, source)
      return true
    })
    if (added) this.count(bytes.length)
    return added
  }

  /** Newest first. */
  list(abs: string): Version[] {
    const sql = 'SELECT id, time, size, source FROM history WHERE path = ? ORDER BY id DESC LIMIT ?'
    return this.o.store.rows<Version>(sql, realPath(abs), MAX_LIST).map((v) => ({ ...v }))
  }

  read(abs: string, id: number): Buffer {
    const known = Number.isInteger(id)
      ? this.o.store.rows<{ hash: string }>('SELECT hash FROM history WHERE id = ? AND path = ?', id, realPath(abs))[0]
      : undefined
    let bytes: Buffer
    try {
      bytes = readFileSync(this.file(known!.hash))
    } catch {
      throw new Error('This version is gone.')
    }
    if (sha256(bytes) !== known!.hash) throw new Error('This version is damaged.')
    return bytes
  }

  /** A file, or a folder with all that is in it. */
  rename(from: string, to: string): void {
    const [old, now] = [realPath(from), realPath(to)]
    const inside = old + sep
    this.o.store.transaction(() => {
      this.o.store.rows('UPDATE history SET path = ? WHERE path = ?', now, old)
      this.o.store.rows(
        'UPDATE history SET path = ?1 || substr(path, length(?2) + 1) WHERE substr(path, 1, length(?2)) = ?2 COLLATE NOCASE',
        now + sep, inside
      )
    })
  }

  /** Files under a folder that have versions and are not there, newest first. */
  gone(root: string): { path: string; time: number }[] {
    const real = realPath(root)
    const inside = real.endsWith(sep) ? real : real + sep
    const sql = 'SELECT path, max(time) AS time FROM history WHERE substr(path, 1, length(?1)) = ?1 COLLATE NOCASE GROUP BY path ORDER BY max(id) DESC'
    const found: { path: string; time: number }[] = []
    for (const { path, time } of this.o.store.rows<{ path: string; time: number }>(sql, inside)) {
      if (found.length < MAX_GONE && !existsSync(path)) found.push({ path, time })
    }
    return found
  }

  forget(abs: string): void {
    this.o.store.rows('DELETE FROM history WHERE path = ?', realPath(abs))
    this.sweep()
  }

  clear(): void {
    this.o.store.rows('DELETE FROM history')
    this.sweep()
  }

  /** 30 days, and 1 GB in all. */
  clean(): void {
    const { store, days = 30, bytes = 1_000_000_000 } = this.o
    store.transaction(() => {
      store.rows('DELETE FROM history WHERE time < ?', this.now() - days * DAY)
      const rows = store.rows<{ id: number; hash: string; size: number }>('SELECT id, hash, size FROM history ORDER BY id')
      const uses = new Map<string, number>()
      let total = 0
      for (const { hash, size } of rows) {
        if (!uses.has(hash)) total += size
        uses.set(hash, (uses.get(hash) ?? 0) + 1)
      }
      let last: number | undefined
      for (const { id, hash, size } of rows) {
        if (total <= bytes) break
        uses.set(hash, uses.get(hash)! - 1)
        if (uses.get(hash) === 0) total -= size
        last = id
      }
      if (last !== undefined) store.rows('DELETE FROM history WHERE id <= ?', last)
    })
    this.sweep()
  }

  private file(hash: string): string {
    return join(this.o.dir, hash.slice(0, 2), hash)
  }

  private put(hash: string, bytes: Buffer): void {
    const file = this.file(hash)
    if (statSync(file, { throwIfNoEntry: false })?.size === bytes.length) return
    mkdirSync(join(this.o.dir, hash.slice(0, 2)), { recursive: true })
    const temp = `${file}.${randomUUID()}.tmp`
    writeFileSync(temp, bytes)
    renameSync(temp, file)
  }

  /** Removes contents that no version names. Inside a transaction, so nobody is about to name them. */
  private sweep(): void {
    let folders: string[]
    try {
      folders = readdirSync(this.o.dir).filter((d) => /^[0-9a-f]{2}$/.test(d))
    } catch {
      return
    }
    const { store } = this.o
    store.transaction(() => {
      const named = new Set(store.rows<{ hash: string }>('SELECT DISTINCT hash FROM history').map((r) => r.hash))
      for (const folder of folders) {
        for (const name of readdirSync(join(this.o.dir, folder))) {
          if (!(HASH.test(name) ? !named.has(name) : /^[0-9a-f]{64}\.[\w-]+\.tmp$/.test(name))) continue
          try {
            unlinkSync(join(this.o.dir, folder, name))
          } catch {
            // In use; the next time, then.
          }
        }
      }
    })
  }

  private count(bytes: number): void {
    this.since.rows++
    this.since.bytes += bytes
    if (this.timer || (this.since.rows < CLEAN_AFTER.rows && this.since.bytes < CLEAN_AFTER.bytes)) return
    this.since = { rows: 0, bytes: 0 }
    this.timer = setTimeout(() => {
      this.timer = undefined
      try {
        this.clean()
      } catch {
        // The next time, then.
      }
    }, 1000)
    this.timer.unref()
  }
}

let opened: History | undefined
const history = (): History => (opened ??= new History({ dir: join(app.getPath('userData'), 'history'), store: store() }))

const changed = () => allWindows().forEach((w) => send(w, 'history:change'))

const told = new Set<string>()
/** Whatever goes wrong with the history, a save must not. */
async function quietly(ctx: WindowContext, run: () => unknown): Promise<void> {
  try {
    if (await run()) changed()
  } catch (e) {
    const { message, code, errcode, syscall } = e as Error & { code?: string; errcode?: number; syscall?: string }
    // Without names of files, which differ every time.
    const reason = code ? [code, errcode, syscall].join() : message
    if (told.has(reason)) return
    told.add(reason)
    log(ctx, 'History', `Local History could not keep a version. ${message}`)
  }
}

/** Call before and after meicode writes a file. */
export const noteVersion = (ctx: WindowContext, abs: string, source: Version['source']): Promise<void> =>
  quietly(ctx, () => history().keep(abs, source))

export const noteRename = (ctx: WindowContext, from: string, to: string): Promise<void> =>
  quietly(ctx, () => {
    history().rename(from, to)
    return true
  })

async function restore(ctx: WindowContext, abs: string, path: string, id: number): Promise<void> {
  const bytes = history().read(abs, id)
  if ((await stat(abs).catch(() => null))?.isDirectory()) throw new Error(`${path} is a folder now.`)
  await noteVersion(ctx, abs, 'before')
  await mkdir(dirname(abs), { recursive: true })
  noteSave(abs)
  await writeFile(abs, bytes)
  await noteVersion(ctx, abs, 'restore')
}

export function registerHistoryIpc(): void {
  const inside = (ctx: WindowContext, path: string) => resolveInWorkspace(rootOf(ctx), path)
  handle('history:list', async (ctx, path: string) => {
    const abs = inside(ctx, path)
    const size = (await stat(abs).catch(() => null))?.size ?? 0
    return { versions: history().list(abs), tooLarge: size > MAX_FILE }
  })
  handle('history:content', (ctx, path: string, id: number) => files.decode(history().read(inside(ctx, path), id), ''))
  handle('history:restore', (ctx, path: string, id: number) => restore(ctx, inside(ctx, path), path, id))
  handle('history:forget', (ctx, path: string) => {
    history().forget(inside(ctx, path))
    changed()
  })
  handle('history:clear', () => {
    history().clear()
    changed()
  })
  handle('history:gone', (ctx) => {
    const root = realPath(rootOf(ctx))
    return history().gone(root).map(({ path, time }) => ({ path: toRel(root, path), time }))
  })
  setTimeout(() => {
    try {
      history().clean()
    } catch {
      // Without a database there is nothing to clean.
    }
  }, 10_000).unref()
}
