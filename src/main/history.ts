import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import { setImmediate } from 'node:timers/promises'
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
/** Autosave writes after every pause in typing. Of one such stretch of the clock, only its last text is kept. */
const AUTO = 5 * 60_000
export const MAX_FILE = 10_000_000
const MAX_LIST = 500
const MAX_GONE = 200
/** A save must not wait long for another program. */
const WAIT = 300
/** Removed at a time, so that nobody has to wait for all of them. */
const BATCH = 100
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
      const [newest] = store.rows<{ id: number; time: number; hash: string; source: string }>('SELECT id, time, hash, source FROM history WHERE path = ? ORDER BY id DESC LIMIT 1', path)
      // Also when nothing is new: the content may be missing or damaged.
      this.put(hash, bytes)
      const auto = newest?.source === 'auto'
      if (newest?.hash === hash) {
        // Saved on purpose now, so the next autosave leaves it.
        if (auto && source === 'save') store.rows("UPDATE history SET source = 'save' WHERE id = ?", newest.id)
        return auto && source === 'save'
      }
      const now = this.now()
      if (auto && source === 'auto' && Math.floor(newest.time / AUTO) === Math.floor(now / AUTO)) {
        store.rows('UPDATE history SET time = ?, hash = ?, size = ? WHERE id = ?', now, hash, bytes.length, newest.id)
        return true
      }
      const sql = 'INSERT INTO history (path, time, hash, size, source) VALUES (?, ?, ?, ?, ?)'
      store.rows(sql, path, now, hash, bytes.length, source)
      return true
    }, WAIT)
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

  /** The file as it is now is kept first, or nothing is changed. `beforeWrite` runs right before it is. */
  async restore(abs: string, id: number, beforeWrite = () => {}): Promise<void> {
    const bytes = this.read(abs, id)
    const found = await stat(abs).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null
      throw e
    })
    if (found?.isDirectory()) throw new Error(`${basename(abs)} is a folder now.`)
    if (found && found.size > MAX_FILE) {
      throw new Error('The file is larger than 10 MB now, so it could not be kept first. Nothing was changed.')
    }
    try {
      await this.keep(abs, 'before')
    } catch (e) {
      throw new Error(`The file as it is now could not be kept, so nothing was changed. ${(e as Error).message}`)
    }
    await mkdir(dirname(abs), { recursive: true })
    beforeWrite()
    await writeFile(abs, bytes)
  }

  /** A file, or a folder with all that is in it. `old`: its real path before it was renamed. */
  rename(old: string, to: string): void {
    const now = realPath(to)
    const inside = old + sep
    this.o.store.transaction(() => {
      this.o.store.rows('UPDATE history SET path = ? WHERE path = ?', now, old)
      this.o.store.rows(
        'UPDATE history SET path = ?1 || substr(path, length(?2) + 1) WHERE substr(path, 1, length(?2)) = ?2 COLLATE NOCASE',
        now + sep, inside
      )
    }, WAIT)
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

  async forget(abs: string): Promise<void> {
    this.o.store.rows('DELETE FROM history WHERE path = ?', realPath(abs))
    await this.sweep()
  }

  async clear(): Promise<void> {
    this.o.store.rows('DELETE FROM history')
    await this.sweep()
  }

  /** 30 days, and 1 GB in all. */
  async clean(): Promise<void> {
    const { store, days = 30, bytes = 1_000_000_000 } = this.o
    store.transaction(() => {
      store.rows('DELETE FROM history WHERE time < ?', this.now() - days * DAY)
      const [all] = store.rows<{ size: number | null }>('SELECT sum(size) AS size FROM (SELECT size FROM history GROUP BY hash)')
      if ((all?.size ?? 0) <= bytes) return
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
    await this.sweep()
  }

  private file(hash: string): string {
    return join(this.o.dir, hash.slice(0, 2), hash)
  }

  private put(hash: string, bytes: Buffer): void {
    const file = this.file(hash)
    try {
      if (sha256(readFileSync(file)) === hash) return
    } catch {
      // Not there.
    }
    mkdirSync(join(this.o.dir, hash.slice(0, 2)), { recursive: true })
    const temp = `${file}.${randomUUID()}.tmp`
    // On the disk before the database names it.
    writeFileSync(temp, bytes, { flush: true })
    renameSync(temp, file)
  }

  /** Removes contents that no version names. Each inside a transaction, so nobody is about to name it. */
  private async sweep(): Promise<void> {
    const { store, dir } = this.o
    const folders = (await readdir(dir).catch(() => [])).filter((d) => /^[0-9a-f]{2}$/.test(d))
    const named = new Set(store.rows<{ hash: string }>('SELECT DISTINCT hash FROM history').map((r) => r.hash))
    const left: string[] = []
    for (const folder of folders) {
      for (const name of await readdir(join(dir, folder)).catch(() => [])) {
        if (HASH.test(name) ? !named.has(name) : /^[0-9a-f]{64}\.[\w-]+\.tmp$/.test(name)) left.push(name)
      }
    }
    for (let at = 0; at < left.length; at += BATCH) {
      store.transaction(() => {
        for (const name of left.slice(at, at + BATCH)) {
          if (store.rows('SELECT 1 FROM history WHERE hash = ? LIMIT 1', name).length > 0) continue
          try {
            unlinkSync(join(dir, name.slice(0, 2), name))
          } catch {
            // In use; the next time, then.
          }
        }
      })
      await setImmediate()
    }
  }

  private count(bytes: number): void {
    this.since.rows++
    this.since.bytes += bytes
    if (this.timer || (this.since.rows < CLEAN_AFTER.rows && this.since.bytes < CLEAN_AFTER.bytes)) return
    this.since = { rows: 0, bytes: 0 }
    this.timer = setTimeout(() => {
      this.timer = undefined
      // If it fails: the next time, then.
      this.clean().catch(() => {})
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

/** A write, with the file as it was before, and after. */
export async function kept<T>(ctx: WindowContext, abs: string, source: Version['source'], write: () => Promise<T>): Promise<T> {
  await noteVersion(ctx, abs, 'before')
  const result = await write()
  await noteVersion(ctx, abs, source)
  return result
}

/** `old`: the real path before the rename. */
export const noteRename = (ctx: WindowContext, old: string, to: string): Promise<void> =>
  quietly(ctx, () => {
    history().rename(old, to)
    return true
  })

async function restore(ctx: WindowContext, abs: string, id: number): Promise<void> {
  try {
    await history().restore(abs, id, () => noteSave(abs))
  } finally {
    changed()
  }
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
  handle('history:restore', (ctx, path: string, id: number) => restore(ctx, inside(ctx, path), id))
  handle('history:forget', async (ctx, path: string) => {
    try {
      await history().forget(inside(ctx, path))
    } finally {
      changed()
    }
  })
  handle('history:clear', async () => {
    try {
      await history().clear()
    } finally {
      changed()
    }
  })
  handle('history:gone', (ctx) => {
    const root = realPath(rootOf(ctx))
    return history().gone(root).map(({ path, time }) => ({ path: toRel(root, path), time }))
  })
  // Without a database there is nothing to clean.
  setTimeout(() => void Promise.resolve().then(() => history().clean()).catch(() => {}), 10_000).unref()
}
