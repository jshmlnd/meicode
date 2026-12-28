import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Item, Repo, WriteResult } from '../shared/api'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS repos (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE COLLATE NOCASE,
  origin TEXT
);
-- AUTOINCREMENT: a deleted note's id must never reach a new note, or a stale tab would save over it.
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('todo', 'note')),
  repo_id INTEGER REFERENCES repos (id),
  text TEXT NOT NULL CHECK (text <> ''),
  done INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL DEFAULT '',
  rev INTEGER NOT NULL DEFAULT 0
);
-- Workflow commands the owner let this repo run.
CREATE TABLE IF NOT EXISTS steps (
  repo_id INTEGER NOT NULL REFERENCES repos (id),
  command TEXT NOT NULL,
  PRIMARY KEY (repo_id, command)
);
-- Commands the owner lets the agent run in this repo without asking.
CREATE TABLE IF NOT EXISTS allowed (
  repo_id INTEGER NOT NULL REFERENCES repos (id),
  command TEXT NOT NULL,
  PRIMARY KEY (repo_id, command)
);
-- Repos that were removed from the recent folders. Their TODOs wait until the folder is opened again.
CREATE TABLE IF NOT EXISTS hidden (
  repo_id INTEGER PRIMARY KEY REFERENCES repos (id)
);
-- Encrypted before they get here.
CREATE TABLE IF NOT EXISTS keys (
  provider TEXT PRIMARY KEY,
  secret BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS trusted (
  repo_id INTEGER PRIMARY KEY REFERENCES repos (id),
  value INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS always_on (
  skill TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
-- Versions of files; the contents lie in a folder, by their hash.
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL COLLATE NOCASE,
  time INTEGER NOT NULL,
  hash TEXT NOT NULL,
  size INTEGER NOT NULL,
  source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS history_path ON history (path, id);
CREATE INDEX IF NOT EXISTS history_hash ON history (hash);
CREATE INDEX IF NOT EXISTS history_time ON history (time);`

const WAIT = 2000

/** The database of notes and TODOs, shared by every window. */
export class Store {
  private db: DatabaseSync

  /** Throws on a damaged file, and leaves it as it is. */
  constructor(file: string) {
    // A second copy of meicode waits its turn instead of failing.
    this.db = new DatabaseSync(file, { timeout: WAIT })
    try {
      // Reading one bad page fails while writing to the others works, so look at all of them first.
      const check = this.db.prepare('PRAGMA quick_check(1)').get() as { quick_check: string }
      if (check.quick_check !== 'ok') throw new Error(`meicode.db is damaged: ${check.quick_check}`)
      this.db.exec(SCHEMA)
    } catch (e) {
      this.db.close()
      throw e
    }
  }

  rows<T>(sql: string, ...args: (string | number | null | Uint8Array)[]): T[] {
    return this.db.prepare(sql).all(...args) as T[]
  }

  /** All of it or nothing, with no other program in between. Waits for one at most `ms`. */
  transaction<T>(run: () => T, ms = WAIT): T {
    this.db.exec(`PRAGMA busy_timeout = ${ms}`)
    try {
      this.db.exec('BEGIN IMMEDIATE')
    } finally {
      this.db.exec(`PRAGMA busy_timeout = ${WAIT}`)
    }
    try {
      const result = run()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      // A full disk has already ended it.
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw e
    }
  }

  /** The repo at `path`; a re-cloned repo takes over the entry of its old folder. */
  repoId(path: string, originId: string | null): number {
    const [known] = this.rows<{ id: number; origin: string | null }>('SELECT id, origin FROM repos WHERE path = ?', path)
    if (known) {
      // Maybe another repo in the same folder: its commands need their own approval.
      if (known.origin !== originId) this.distrust(known.id)
      if (originId) this.rows('UPDATE repos SET origin = ? WHERE id = ?', originId, known.id)
      return known.id
    }
    const moved = this.rows<{ id: number; path: string }>(
      'SELECT id, path FROM repos WHERE origin = ? ORDER BY id DESC', originId
    ).find((r) => !existsSync(r.path))
    if (moved) {
      this.rows('UPDATE repos SET path = ? WHERE id = ?', path, moved.id)
      // Any folder can claim an origin, so trust does not move with it.
      this.distrust(moved.id)
      return moved.id
    }
    return this.rows<{ id: number }>('INSERT INTO repos (path, origin) VALUES (?, ?) RETURNING id', path, originId)[0]!.id
  }

  private distrust(repoId: number): void {
    this.rows('DELETE FROM steps WHERE repo_id = ?', repoId)
    this.rows('DELETE FROM allowed WHERE repo_id = ?', repoId)
    this.rows('DELETE FROM trusted WHERE repo_id = ?', repoId)
  }

  setHidden(repoId: number, hidden: boolean): void {
    this.rows(hidden ? 'INSERT OR IGNORE INTO hidden VALUES (?)' : 'DELETE FROM hidden WHERE repo_id = ?', repoId)
  }

  list(): { repos: Repo[]; items: Item[] } {
    return {
      repos: this.rows<{ id: number; path: string; hidden: number }>('SELECT id, path, id IN (SELECT repo_id FROM hidden) AS hidden FROM repos').map(({ id, path, hidden }) => ({
        id, name: basename(path) || path, path, hidden: hidden === 1
      })),
      items: this.rows<Omit<Item, 'done'> & { done: number }>(
        'SELECT id, kind, repo_id AS repoId, text, done FROM items ORDER BY id'
      ).map((i) => ({ ...i, done: i.done === 1 }))
    }
  }

  add(kind: Item['kind'], repoId: number | null, text: string): number {
    const sql = 'INSERT INTO items (kind, repo_id, text) VALUES (?, ?, ?) RETURNING id'
    return this.rows<{ id: number }>(sql, kind, repoId, text.trim())[0]!.id
  }

  setText(id: number, text: string): void {
    this.rows('UPDATE items SET text = ? WHERE id = ?', text.trim(), id)
  }

  setDone(id: number, done: boolean): void {
    this.rows('UPDATE items SET done = ? WHERE id = ?', Number(done), id)
  }

  move(id: number, repoId: number | null): void {
    this.rows('UPDATE items SET repo_id = ? WHERE id = ?', repoId, id)
  }

  remove(id: number): void {
    this.rows('DELETE FROM items WHERE id = ?', id)
  }

  clearDone(repoId: number | null): void {
    this.rows("DELETE FROM items WHERE kind = 'todo' AND done = 1 AND repo_id IS ?", repoId)
  }

  readNote(id: number): { text: string; stamp: string } {
    const [note] = this.rows<{ body: string; rev: number }>("SELECT body, rev FROM items WHERE id = ? AND kind = 'note'", id)
    if (!note) throw new Error('This note was deleted.')
    return { text: note.body, stamp: String(note.rev) }
  }

  /** With `expectedStamp`, refuses to overwrite a note that changed since. */
  writeNote(id: number, text: string, expectedStamp?: string): WriteResult {
    const { stamp } = this.readNote(id)
    const [written] = this.rows<{ rev: number }>(
      'UPDATE items SET body = ?, rev = rev + 1 WHERE id = ? AND rev = ? RETURNING rev', text, id, Number(expectedStamp ?? stamp)
    )
    return written ? { stamp: String(written.rev) } : { conflict: true }
  }

  repoPath(id: number): string {
    const [repo] = this.rows<{ path: string }>('SELECT path FROM repos WHERE id = ?', id)
    if (!repo) throw new Error('This repository is not known.')
    return repo.path
  }

  unapproved(repoId: number, commands: string[]): string[] {
    return commands.filter((c) => this.rows('SELECT 1 FROM steps WHERE repo_id = ? AND command = ?', repoId, c).length === 0)
  }

  approve(repoId: number, commands: string[]): void {
    for (const c of commands) this.rows('INSERT OR IGNORE INTO steps VALUES (?, ?)', repoId, c)
  }

  isAllowed(repoId: number, command: string): boolean {
    return this.rows('SELECT 1 FROM allowed WHERE repo_id = ? AND command = ?', repoId, command).length > 0
  }

  allow(repoId: number, command: string): void {
    this.rows('INSERT OR IGNORE INTO allowed VALUES (?, ?)', repoId, command)
  }

  allowed(repoId: number): string[] {
    const sql = 'SELECT command FROM allowed WHERE repo_id = ? ORDER BY command'
    return this.rows<{ command: string }>(sql, repoId).map((r) => r.command)
  }

  forget(repoId: number, command: string): void {
    this.rows('DELETE FROM allowed WHERE repo_id = ? AND command = ?', repoId, command)
  }

  /** Whether language tools may run the repo's code. Null until the owner chose. */
  trusted(repoId: number): boolean | null {
    const [row] = this.rows<{ value: number }>('SELECT value FROM trusted WHERE repo_id = ?', repoId)
    return row ? row.value === 1 : null
  }

  setTrusted(repoId: number, on: boolean): void {
    this.rows('INSERT OR REPLACE INTO trusted VALUES (?, ?)', repoId, Number(on))
  }

  key(provider: string): Uint8Array | null {
    return this.rows<{ secret: Uint8Array }>('SELECT secret FROM keys WHERE provider = ?', provider)[0]?.secret ?? null
  }

  setKey(provider: string, secret: Uint8Array | null): void {
    if (secret) this.rows('INSERT OR REPLACE INTO keys VALUES (?, ?)', provider, secret)
    else this.rows('DELETE FROM keys WHERE provider = ?', provider)
  }

  /** Null until the owner chose. */
  alwaysOn(skill: string): boolean | null {
    const [row] = this.rows<{ value: number }>('SELECT value FROM always_on WHERE skill = ?', skill)
    return row ? row.value === 1 : null
  }

  setAlwaysOn(skill: string, on: boolean): void {
    this.rows('INSERT OR REPLACE INTO always_on VALUES (?, ?)', skill, Number(on))
  }

  close(): void {
    this.db.close()
  }
}
