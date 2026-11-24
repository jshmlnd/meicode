import { existsSync, realpathSync } from 'node:fs'
import { lstat, mkdir, readFile, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { Change } from '../shared/api'
import type { Git } from './git'
import { toRel } from './paths'

export interface Checkpoint {
  id: string
  /** Call before the agent's own tools change a file. Throws if that could not be undone. */
  touch(abs: string): Promise<void>
  changes(): Promise<Change[]>
  /** Null if the file did not exist. */
  original(path: string): Promise<Buffer | null>
  revert(path: string): Promise<void>
  /** Returns the paths that could not be restored. */
  restore(): Promise<string[]>
}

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

const list = (text: string) => text.split('\0').filter(Boolean)
const lines = (paths: string[]) => paths.map((p) => p + '\0').join('')
const isBehind = (links: string[], path: string) => links.some((l) => path === l || path.startsWith(l + '/'))

/** Attributes that make git write other bytes than it read. */
const CONVERTS = /^(text(=|$)|eol=|crlf(=|$)|ident$|working-tree-encoding=)/

/** Trees of all tracked and untracked files, kept under a hidden ref. */
class Repo {
  private settings?: { args: string[]; env: Record<string, string> }
  /** Folders that lead elsewhere (junctions), as the last snapshot found them. Git would walk into them. */
  private links: string[] = []

  constructor(
    private git: Git,
    private top: string,
    private gitDir: string,
    private prefix: string
  ) {}

  private get index(): string {
    return join(this.gitDir, 'meicode-index')
  }

  /** Worktrees share their refs, except these. */
  private get refs(): string {
    return existsSync(join(this.gitDir, 'commondir')) ? 'refs/worktree/meicode/checkpoints/' : 'refs/meicode/checkpoints/'
  }

  private async out(args: string[], input?: string): Promise<string> {
    return (await this.git.raw(args, { cwd: this.top, input })).toString()
  }

  /** For commands that end with code 1, and no output, when there is nothing to tell. */
  private async found(args: string[], input?: string): Promise<string[]> {
    return list(await this.out(args, input).catch((e: Error) => (e.message ? Promise.reject(e) : '')))
  }

  /** On an index of its own, with every file as it is: no line ending or filter changes it. */
  private async own(args: string[], input?: string): Promise<string> {
    this.settings ??= await this.exact()
    const { args: config, env } = this.settings
    return (await this.git.raw([...config, ...args], { cwd: this.top, input, env })).toString()
  }

  private async exact(): Promise<{ args: string[]; env: Record<string, string> }> {
    const [emptyTree, file, names] = await Promise.all([
      this.out(['hash-object', '-t', 'tree', '--stdin']),
      this.out(['rev-parse', '--git-path', 'info/attributes']),
      this.found(['config', '-z', '--name-only', '--get-regexp', '^filter\\.'])
    ])
    // Git always reads this file.
    const own = await readFile(resolve(this.top, file.trim()), 'utf8').catch(missing)
    for (const line of (own ?? '').split(/\r?\n/)) {
      const [, ...attributes] = line.trim().split(/\s+/)
      if (!line.startsWith('#') && attributes.some((a) => CONVERTS.test(a))) {
        throw new Error('Line ending rules in .git/info/attributes would make a checkpoint inexact. Move them to .gitattributes.')
      }
    }
    const filters = [...new Set(names.map((n) => n.slice(0, n.lastIndexOf('.'))))]
    const config = [
      'core.autocrlf=false', 'core.safecrlf=false', 'core.symlinks=true', 'core.longpaths=true', 'core.splitIndex=false',
      'core.sparseCheckout=false', 'core.attributesFile=/dev/null', 'advice.addEmbeddedRepo=false',
      ...filters.flatMap((f) => [`${f}.clean=`, `${f}.smudge=`, `${f}.process=`, `${f}.required=false`])
    ]
    return {
      args: config.flatMap((c) => ['-c', c]),
      env: { GIT_INDEX_FILE: this.index, GIT_ATTR_SOURCE: emptyTree.trim(), GIT_ATTR_NOSYSTEM: '1' }
    }
  }

  private async snapshot(): Promise<string> {
    // Left behind when meicode was ended in the middle.
    const lock = `${this.index}.lock`
    const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0)
    // shortcut: a checkpoint that takes 10 minutes in another meicode would be disturbed; ask who holds it then
    if (age > 600_000) await rm(lock, { force: true })
    try {
      return await this.take().catch(async (e: Error) => {
        if (/unable to index file|info\/attributes/.test(e.message)) throw e
        // Damaged, or git has cleaned up objects it relies on: once more from nothing.
        await rm(this.index, { force: true })
        return this.take()
      })
    } catch (e) {
      throw new Error(`The files could not be saved in a checkpoint. ${(e as Error).message}`)
    }
  }

  private async take(): Promise<string> {
    const known = list(await this.own(['ls-files', '-c', '-o', '--exclude-standard', '-z']))
    this.links = await junctions(this.top, known)
    await this.addAll()
    const ignored = ['ls-files', '-c', '-i', '--exclude-standard', '-z']
    const tracked = list(await this.out(ignored)).filter((p) => !isBehind(this.links, p))
    if (tracked.length > 0) await this.own(['update-index', '--add', '--remove', '-z', '--stdin'], lines(tracked))
    // Ignored since an earlier checkpoint: no longer ours to list or remove.
    const keep = new Set(tracked)
    const stale = list(await this.own(ignored)).filter((p) => !keep.has(p))
    await this.forget([...stale, ...known.filter((p) => isBehind(this.links, p))])
    return this.writeTree()
  }

  private async addAll(): Promise<void> {
    const skipped = [...this.links]
    for (;;) {
      try {
        await this.own(['add', '-A', '--', '.', ...skipped.map((s) => `:(exclude,literal)${s}`)])
        return
      } catch (e) {
        // A repo without commits has nothing git could record.
        const empty = /'(.+)\/' does not have a commit checked out/.exec((e as Error).message)?.[1]
        if (!empty || skipped.includes(empty)) throw e
        skipped.push(empty)
      }
    }
  }

  private async forget(paths: string[]): Promise<void> {
    if (paths.length > 0) await this.own(['update-index', '--force-remove', '-z', '--stdin'], lines(paths))
  }

  private async writeTree(): Promise<string> {
    const tree = (await this.own(['write-tree'])).trim()
    // Git may answer from memory with one it has cleaned up.
    await this.own(['cat-file', '-e', tree])
    return tree
  }

  private async numbers(): Promise<number[]> {
    const names = await this.out(['for-each-ref', '--format=%(refname)', this.refs])
    return names.split('\n').map((n) => Number(/\d+$/.exec(n)?.[0])).filter(Boolean).sort((a, b) => b - a)
  }

  private async save(tree: string): Promise<Checkpoint> {
    const taken = await this.numbers()
    const n = Math.max(Date.now(), (taken[0] ?? 0) + 1)
    await this.out(['update-ref', `${this.refs}${n}`, tree, ''])
    const old = taken.slice(KEPT - 1)
    if (old.length > 0) await this.out(['update-ref', '--stdin'], old.map((o) => `delete ${this.refs}${o}\n`).join(''))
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
    const entry = await this.out(['--literal-pathspecs', 'ls-tree', '-z', '--full-tree', tree, '--', path])
    const [, mode, sha] = /^(\d+) \w+ ([0-9a-f]+)\t/.exec(entry) ?? []
    if (mode && !mode.startsWith('100')) throw new Error(`${path} is not a plain file.`)
    return sha ? this.git.raw(['cat-file', 'blob', sha], { cwd: this.top }) : null
  }

  private async putBack(tree: string, path: string): Promise<void> {
    await put(join(this.top, path), await this.blob(tree, path))
  }

  begin = (): Promise<Checkpoint> => inTurn(this.gitDir, async () => this.save(await this.snapshot()))

  async list(): Promise<{ id: string; time: number }[]> {
    return (await this.numbers()).map((n) => ({ id: `git:${n}`, time: n }))
  }

  async get(id: string): Promise<Checkpoint> {
    const n = /^git:(\d+)$/.exec(id)?.[1]
    const tree = n && (await this.out(['rev-parse', '--verify', '--quiet', `${this.refs}${n}`]).catch(() => ''))
    if (!tree) throw new Error('This checkpoint is gone.')
    return this.at(Number(n), tree.trim())
  }

  private at(n: number, tree: string): Checkpoint {
    return {
      id: `git:${n}`,
      touch: (abs) => this.requireCovered(abs),
      changes: () =>
        inTurn(this.gitDir, async () =>
          (await this.diff(tree, await this.snapshot()))
            .filter((c) => c.path.startsWith(this.prefix))
            .map((c) => ({ ...c, path: c.path.slice(this.prefix.length) }))
        ),
      original: (path) => this.blob(tree, this.prefix + path),
      revert: (path) => this.putBack(tree, this.prefix + path),
      restore: () => inTurn(this.gitDir, () => this.restore(tree))
    }
  }

  /** The agent's own changes need no yes, so they must be such that they can be undone. */
  private async requireCovered(abs: string): Promise<void> {
    const path = toRel(realpathSync.native(this.top), abs)
    const parts = path.split('/')
    const inner = parts.slice(0, -1).some((_, i) => existsSync(join(this.top, ...parts.slice(0, i + 1), '.git')))
    const why = inner
      ? 'it belongs to another repository inside this one'
      : (await this.found(['check-ignore', '-z', '--stdin'], path + '\0')).length > 0 && 'git ignores it'
    if (why) throw new Error(`${path} was not changed: ${why}, so it cannot be undone. Ask the user, or use run_command.`)
  }

  private async restore(tree: string): Promise<string[]> {
    let current = await this.snapshot()
    const { links } = this
    // Ignored since: still there, but not in the snapshot. Their text must be kept too.
    const unseen: string[] = []
    for (const { path, status } of await this.diff(tree, current)) {
      if (status !== 'deleted' || isBehind(links, path)) continue
      if ((await lstat(join(this.top, path)).catch(missing))?.isFile()) unseen.push(path)
    }
    if (unseen.length > 0) {
      await this.own(['update-index', '--add', '-z', '--stdin'], lines(unseen))
      current = await this.writeTree()
    }
    // So that the restore itself can be undone.
    await this.save(current)

    const changes = await this.diff(tree, current)
    // Where files were, git would write through the link; this removes only the link.
    for (const link of links) if (changes.some((c) => isBehind([link], c.path))) await rmdir(join(this.top, link))
    const ignores = changes.filter((c) => basename(c.path) === '.gitignore').map((c) => c.path)
    for (const path of ignores) await this.putBack(tree, path)
    if (ignores.length > 0) await this.own(['update-index', '--add', '--remove', '-z', '--stdin'], lines(ignores))
    // What either set of rules ignores stays.
    const made = changes.filter((c) => c.status === 'added' && !ignores.includes(c.path)).map((c) => c.path)
    const kept = made.length > 0 ? await this.found(['check-ignore', '--no-index', '-z', '--stdin'], lines(made)) : []
    await this.forget(kept)
    current = await this.writeTree()

    await this.own(['read-tree', '-m', '-u', current, tree]).catch(async () => {
      // It does all or nothing; do what can be done.
      for (const { path } of await this.diff(tree, current)) await this.putBack(tree, path).catch(() => {})
      await this.own(['read-tree', tree])
    })
    await this.own(['update-index', '-q', '--refresh']).catch(() => {})
    const left = list(await this.own(['diff-files', '--name-only', '--ignore-submodules=dirty', '-z']))
    for (const path of made) if (!kept.includes(path) && (await lstat(join(this.top, path)).catch(missing))) left.push(path)
    return [...new Set(left)]
  }
}

async function junctions(top: string, paths: string[]): Promise<string[]> {
  const folders = new Set<string>()
  for (const path of paths) {
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) {
      const folder = path.slice(0, at)
      if (folders.has(folder)) break
      folders.add(folder)
    }
  }
  const found = await Promise.all(
    [...folders].map(async (f) => ((await lstat(join(top, f)).catch(missing))?.isSymbolicLink() ? [f] : []))
  )
  return found.flat()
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
