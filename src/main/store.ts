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
);`

/** The database of notes and TODOs, shared by every window. */
export class Store {
  private db: DatabaseSync

  /** Throws on a damaged file, and leaves it as it is. */
  constructor(file: string) {
    // A second copy of meicode waits its turn instead of failing.
    this.db = new DatabaseSync(file, { timeout: 2000 })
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

  private rows<T>(sql: string, ...args: (string | number | null)[]): T[] {
    return this.db.prepare(sql).all(...args) as T[]
  }

  /** The repo at `path`; a re-cloned repo takes over the entry of its old folder. */
  repoId(path: string, originId: string | null): number {
    const [known] = this.rows<{ id: number; origin: string | null }>('SELECT id, origin FROM repos WHERE path = ?', path)
    if (known) {
      // Maybe another repo in the same folder: its commands need their own approval.
      if (known.origin !== originId) this.rows('DELETE FROM steps WHERE repo_id = ?', known.id)
      if (originId) this.rows('UPDATE repos SET origin = ? WHERE id = ?', originId, known.id)
      return known.id
    }
    const moved = this.rows<{ id: number; path: string }>(
      'SELECT id, path FROM repos WHERE origin = ? ORDER BY id DESC', originId
    ).find((r) => !existsSync(r.path))
    if (moved) {
      this.rows('UPDATE repos SET path = ? WHERE id = ?', path, moved.id)
      // Any folder can claim an origin, so trust does not move with it.
      this.rows('DELETE FROM steps WHERE repo_id = ?', moved.id)
      return moved.id
    }
    return this.rows<{ id: number }>('INSERT INTO repos (path, origin) VALUES (?, ?) RETURNING id', path, originId)[0]!.id
  }

  list(): { repos: Repo[]; items: Item[] } {
    return {
      repos: this.rows<{ id: number; path: string }>('SELECT id, path FROM repos').map(({ id, path }) => ({
        id, name: basename(path) || path, path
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

  close(): void {
    this.db.close()
  }
}
