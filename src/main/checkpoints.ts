import { mkdir, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Change } from '../shared/api'
import type { Git } from './git'
import { toRel } from './paths'

export interface Checkpoint {
  id: string
  /** Call before the agent's own tools change a file. */
  touch(abs: string): Promise<void>
  changes(): Promise<Change[]>
  /** Null if the file did not exist. */
  original(path: string): Promise<Buffer | null>
  revert(path: string): Promise<void>
  /** Returns the paths that could not be restored. */
  restore(): Promise<string[]>
}

const REFS = 'refs/meicode/checkpoints/'
const KEPT = 50
const missing = (e: NodeJS.ErrnoException) => {
  if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null
  throw e
}

async function put(abs: string, bytes: Buffer | null): Promise<void> {
  if (!bytes) return unlink(abs).catch((e) => void missing(e))
  await mkdir(dirname(abs), { recursive: true })
  await writeFile(abs, bytes)
}

// Windows on one repo share its index, so they take turns.
const turns = new Map<string, Promise<unknown>>()
function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
  const result = (turns.get(key) ?? Promise.resolve()).then(run)
  turns.set(key, result.catch(() => {}))
  return result
}

/** Trees of all tracked and untracked files, kept under a hidden ref. */
class Repo {
  /** The empty tree. */
  private noAttributes?: string

  constructor(
    private git: Git,
    private top: string,
    private gitDir: string,
    private prefix: string
  ) {}

  private get index(): string {
    return join(this.gitDir, 'meicode-index')
  }

  private async out(args: string[], input?: string): Promise<string> {
    return (await this.git.raw(args, { cwd: this.top, input })).toString()
  }

  /** On an index of its own, with every file as it is: no line ending or filter changes it. */
  private async own(args: string[], input?: string): Promise<string> {
    this.noAttributes ??= (await this.out(['hash-object', '-t', 'tree', '--stdin'])).trim()
    const config = [
      'core.autocrlf=false', 'core.safecrlf=false', 'core.symlinks=true', 'core.longpaths=true', 'core.splitIndex=false',
      'core.fsmonitor=false', 'core.sparseCheckout=false', 'advice.addEmbeddedRepo=false'
    ].flatMap((c) => ['-c', c])
    const env = { GIT_INDEX_FILE: this.index, GIT_ATTR_SOURCE: this.noAttributes }
    return (await this.git.raw([...config, ...args], { cwd: this.top, input, env })).toString()
  }

  private async addAll(): Promise<void> {
    const skipped: string[] = []
    let rebuilt = false
    for (;;) {
      try {
        await this.own(['add', '-A', '--', '.', ...skipped.map((s) => `:(exclude,literal)${s}`)])
        return
      } catch (e) {
        const { message } = e as Error
        // A repo without commits has nothing git could record.
        const empty = /'(.+)\/' does not have a commit checked out/.exec(message)?.[1]
        if (empty && !skipped.includes(empty)) skipped.push(empty)
        else if (!rebuilt && /index file|bad signature|unknown index|unable to read|index uses/i.test(message) && !/unable to index file/.test(message)) {
          rebuilt = true
          await rm(this.index, { force: true })
        } else throw new Error(`The files could not be saved in a checkpoint. ${message}`)
      }
    }
  }

  private async snapshot(): Promise<string> {
    // Left behind when meicode was ended in the middle.
    const lock = `${this.index}.lock`
    const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0)
    // shortcut: a checkpoint that takes 10 minutes in another meicode would be disturbed; ask who holds it then
    if (age > 600_000) await rm(lock, { force: true })
    await this.addAll()
    const ignored = ['ls-files', '-c', '-i', '--exclude-standard', '-z']
    const tracked = await this.out(ignored)
    if (tracked) await this.own(['update-index', '--add', '--remove', '-z', '--stdin'], tracked)
    // Ignored since an earlier checkpoint: no longer ours to list or remove.
    const keep = new Set(tracked.split('\0'))
    const stale = (await this.own(ignored)).split('\0').filter((p) => p && !keep.has(p))
    if (stale.length > 0) await this.own(['update-index', '--force-remove', '-z', '--stdin'], stale.map((p) => p + '\0').join(''))
    return (await this.own(['write-tree'])).trim()
  }

  private async numbers(): Promise<number[]> {
    const names = await this.out(['for-each-ref', '--format=%(refname:lstrip=3)', REFS])
    return names.split('\n').map(Number).filter(Boolean).sort((a, b) => b - a)
  }

  private async save(): Promise<Checkpoint> {
    const tree = await this.snapshot()
    const taken = await this.numbers()
    const n = Math.max(Date.now(), (taken[0] ?? 0) + 1)
    await this.out(['update-ref', `${REFS}${n}`, tree, ''])
    const old = taken.slice(KEPT - 1)
    if (old.length > 0) await this.out(['update-ref', '--stdin'], old.map((o) => `delete ${REFS}${o}\n`).join(''))
    return this.at(n, tree)
  }

  private async diff(from: string, to: string): Promise<Change[]> {
    const parts = (await this.out(['diff-tree', '-r', '-z', '--no-renames', '--name-status', from, to])).split('\0')
    const changes: Change[] = []
    for (let i = 0; i + 1 < parts.length; i += 2) {
      changes.push({ path: parts[i + 1]!, status: parts[i] === 'A' ? 'added' : parts[i] === 'D' ? 'deleted' : 'modified' })
    }
    return changes
  }

  private async blob(tree: string, path: string): Promise<Buffer | null> {
    const found = await this.out(['--literal-pathspecs', 'ls-tree', '-z', '--full-tree', tree, '--', path])
    const sha = /^\d+ blob ([0-9a-f]+)\t/.exec(found)?.[1]
    return sha ? this.git.raw(['cat-file', 'blob', sha], { cwd: this.top }) : null
  }

  begin = (): Promise<Checkpoint> => inTurn(this.gitDir, () => this.save())

  async list(): Promise<{ id: string; time: number }[]> {
    return (await this.numbers()).map((n) => ({ id: `git:${n}`, time: n }))
  }

  async get(id: string): Promise<Checkpoint> {
    const n = /^git:(\d+)$/.exec(id)?.[1]
    const tree = n && (await this.out(['rev-parse', '--verify', '--quiet', `${REFS}${n}`]).catch(() => ''))
    if (!tree) throw new Error('This checkpoint is gone.')
    return this.at(Number(n), tree.trim())
  }

  private at(n: number, tree: string): Checkpoint {
    return {
      id: `git:${n}`,
      touch: async () => {},
      changes: () =>
        inTurn(this.gitDir, async () =>
          (await this.diff(tree, await this.snapshot()))
            .filter((c) => c.path.startsWith(this.prefix))
            .map((c) => ({ ...c, path: c.path.slice(this.prefix.length) }))
        ),
      original: (path) => this.blob(tree, this.prefix + path),
      revert: async (path) => put(join(this.top, this.prefix + path), await this.blob(tree, this.prefix + path)),
      restore: () => inTurn(this.gitDir, () => this.restore(tree))
    }
  }

  private async restore(tree: string): Promise<string[]> {
    // So that the restore itself can be undone.
    await this.save()
    let current = await this.snapshot()
    // First the ignore files: without them, ignored files count as created since, and would be removed.
    for (let round = 0; round < 5; round++) {
      const ignores = (await this.diff(tree, current)).filter((c) => basename(c.path) === '.gitignore')
      if (ignores.length === 0) break
      for (const { path } of ignores) await put(join(this.top, path), await this.blob(tree, path))
      current = await this.snapshot()
    }
    // What it could not do is found by looking.
    await this.own(['read-tree', '-m', '-u', current, tree]).catch(() => {})
    return (await this.diff(tree, await this.snapshot())).map((c) => c.path)
  }
}

const memory = new Map<string, { root: string; time: number; originals: Map<string, Buffer | null> }>()

/** Without git: only what the agent's own tools changed, until meicode quits. */
class Memory {
  constructor(private root: string) {}

  begin = async (): Promise<Checkpoint> => {
    let n = Date.now()
    while (memory.has(`mem:${n}`)) n++
    memory.set(`mem:${n}`, { root: this.root, time: n, originals: new Map() })
    return this.get(`mem:${n}`)
  }

  async list(): Promise<{ id: string; time: number }[]> {
    return [...memory]
      .filter(([, c]) => c.root === this.root)
      .map(([id, c]) => ({ id, time: c.time }))
      .sort((a, b) => b.time - a.time)
  }

  async get(id: string): Promise<Checkpoint> {
    const entry = memory.get(id)
    if (entry?.root !== this.root) throw new Error('This checkpoint is gone.')
    const { originals } = entry
    const bytesNow = (abs: string) => readFile(abs).catch(missing)
    const touch = async (abs: string) => {
      const path = toRel(this.root, abs)
      if (!originals.has(path)) originals.set(path, await bytesNow(abs))
    }
    const revert = (path: string) => put(join(this.root, path), originals.get(path) ?? null)
    const changes = async () => {
      const found: Change[] = []
      for (const [path, before] of [...originals].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const now = await bytesNow(join(this.root, path))
        if (before === null ? now === null : now !== null && before.equals(now)) continue
        found.push({ path, status: before === null ? 'added' : now === null ? 'deleted' : 'modified' })
      }
      return found
    }
    return {
      id,
      touch,
      changes,
      original: async (path) => originals.get(path) ?? null,
      revert: async (path) => {
        if (originals.has(path)) await revert(path)
      },
      restore: async () => {
        const undo = await this.begin()
        const failed: string[] = []
        for (const { path } of await changes()) {
          await undo.touch(join(this.root, path))
          await revert(path).catch(() => failed.push(path))
        }
        return failed
      }
    }
  }
}

export class Checkpoints {
  constructor(
    private root: string,
    private git: Git
  ) {}

  private async kind(): Promise<Repo | Memory> {
    const repo = await this.git.topLevel()
    return repo ? new Repo(this.git, repo.top, repo.gitDir, repo.prefix) : new Memory(this.root)
  }

  async begin(): Promise<Checkpoint> {
    return (await this.kind()).begin()
  }

  async get(id: string): Promise<Checkpoint> {
    // The agent may have made the folder a repo since.
    return id.startsWith('mem:') ? new Memory(this.root).get(id) : (await this.kind()).get(id)
  }

  async list(): Promise<{ id: string; time: number }[]> {
    return (await this.kind()).list()
  }
}
