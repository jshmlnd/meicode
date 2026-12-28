import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import type { BlameLine, Commit, GitResult, GitStatus } from '../shared/api'
import { parseBlamePorcelain, parseLog, parseStatusV2 } from './git-parse'
import type { ChildProcess } from 'node:child_process'
import { execHost, type ExecResult, killTree } from './spawn'

/** Settings that win over the repo's, as environment variables. */
const config = (settings: Record<string, string>): Record<string, string> =>
  Object.fromEntries([
    ['GIT_CONFIG_COUNT', String(Object.keys(settings).length)],
    ...Object.entries(settings).flatMap(([key, value], i) => [[`GIT_CONFIG_KEY_${i}`, key], [`GIT_CONFIG_VALUE_${i}`, value]])
  ])

const SAFE = {
  // A folder that only looks like a repo could bring settings that run commands.
  'safe.bareRepository': 'explicit',
  // A program of the repo's choice, run by every look at it.
  'core.fsmonitor': 'false'
}

const ENV = {
  // Messages are matched below, so they must not be translated.
  LC_ALL: 'C.UTF-8',
  // Nobody can see an editor git opens; take its default message instead.
  GIT_EDITOR: 'true',
  ...config(SAFE)
}
/** For what the owner did not ask for: no hook runs. */
export const QUIET = { ...ENV, ...config({ ...SAFE, 'core.hooksPath': '/dev/null' }) }

// The fields parseLog reads, each ended by a zero byte, which no message can hold.
const LOG_FORMAT = '%H%x00%an%x00%at%x00%s%x00%b'

const editorText = (raw: string) => raw.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')

export const isWithin = (outer: string, inner: string) => {
  const path = relative(outer, inner)
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

/** One name for a remote, however it is written, without any sign-in details. */
export function originId(url: string): string | null {
  return (
    url
      .trim()
      .toLowerCase()
      .replace(/^[a-z][a-z0-9+.:-]*:\/\//, '')
      .replace(/^[^/]*@/, '')
      .replace(':', '/')
      .replace(/\/$/, '')
      .replace(/\.git$/, '') || null
  )
}

export class Git {
  private queue: Promise<unknown> = Promise.resolve()
  private network: ChildProcess | undefined

  constructor(
    private root: string,
    private log: (text: string) => void
  ) {}

  private read(args: string[]): Promise<ExecResult> {
    return execHost('git', ['--no-optional-locks', ...args], { cwd: this.root, env: QUIET })
  }

  /** Commands that change the repo run one at a time, or they fight over git's index lock. */
  private change(args: string[], input?: string, network = false): Promise<ExecResult> {
    const run = async () => {
      this.log(`> git ${args.join(' ')}`)
      const onStart = (child: ChildProcess) => {
        if (network) this.network = child
      }
      const result = await execHost('git', args, { cwd: this.root, env: ENV, input, onStart })
      if (network) this.network = undefined
      const output = (result.stdout + result.stderr).trim()
      if (output) this.log(output)
      return result
    }
    const result = this.queue.then(run)
    this.queue = result.catch(() => {})
    return result
  }

  private async must(result: Promise<ExecResult>): Promise<string> {
    const { code, stdout, stderr } = await result
    if (code !== 0) throw new Error((stderr || stdout).trim())
    return stdout
  }

  private async report(result: Promise<ExecResult>): Promise<GitResult> {
    const { code, stdout, stderr } = await result
    const output = (stdout + stderr).trim()
    if (code === 0) return { ok: true, output }
    return { ok: false, code: /has no upstream branch|no tracking information/.test(output) ? 'noUpstream' : 'failed', output }
  }

  /** Which repo this is. A folder outside git is its own. */
  async identity(): Promise<{ root: string; originId: string | null }> {
    const [top, origin] = await Promise.all([
      this.read(['rev-parse', '--show-toplevel']),
      this.read(['config', '--get', 'remote.origin.url'])
    ])
    const folder = realpathSync.native(this.root)
    const root = top.stdout.trim() ? realpathSync.native(top.stdout.trim()) : folder
    // A folder's settings can name any other as its work tree, and so borrow the trust in that one.
    return { root: isWithin(root, folder) ? root : folder, originId: originId(origin.stdout) }
  }

  /** Null outside a repo. `prefix` leads from its top to this folder. */
  async topLevel(): Promise<{ top: string; gitDir: string; prefix: string } | null> {
    const { code, stdout, stderr } = await this.read(['rev-parse', '--show-toplevel', '--absolute-git-dir', '--show-prefix'])
    if (stderr.includes('dubious ownership')) throw new Error(stderr.trim())
    const [top, gitDir, prefix] = stdout.split(/\r?\n/)
    if (code !== 0 || !top || !gitDir || !isWithin(realpathSync.native(top), realpathSync.native(this.root))) return null
    return { top, gitDir, prefix: prefix ?? '' }
  }

  /** Where git finds programs or settings besides its own folder: its hooks, and files its settings include. */
  async closed(): Promise<string[]> {
    const [hooks, includes] = await Promise.all([
      execHost('git', ['rev-parse', '--git-path', 'hooks'], { cwd: this.root, env: ENV }),
      this.read(['config', '--show-origin', '-z', '--get-regexp', '^include(if\\..*)?\\.path$'])
    ])
    const root = realpathSync.native(this.root)
    const parts = includes.stdout.split('\0')
    const included: string[] = []
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const file = resolve(root, parts[i]!.replace(/^file:/, ''))
      const path = parts[i + 1]!.slice(parts[i + 1]!.indexOf('\n') + 1).replace(/^~(?=[\\/])/, homedir())
      included.push(resolve(dirname(file), path))
    }
    const real = (path: string) => (existsSync(path) ? realpathSync.native(path) : path)
    return [resolve(root, hooks.stdout.trim() || '.git/hooks'), ...included].map(real)
  }

  /** Output as bytes; throws on failure. */
  async raw(args: string[], opts: { cwd: string; env?: Record<string, string>; input?: string; maxBuffer?: number }): Promise<Buffer> {
    const result = await execHost('git', args, { ...opts, env: { ...QUIET, ...opts.env }, encoding: 'latin1' })
    const bytes = (text: string) => Buffer.from(text, 'latin1')
    if (result.code !== 0) throw new Error(bytes(result.stderr || result.stdout).toString().trim())
    return bytes(result.stdout)
  }

  async status(): Promise<GitStatus | null> {
    const [status, prefix] = await Promise.all([
      this.read(['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all']),
      this.read(['rev-parse', '--show-prefix'])
    ])
    if (status.code !== 0 && status.stderr.includes('not a git repository')) return null
    return parseStatusV2(await this.must(Promise.resolve(status)), prefix.stdout.trim())
  }

  private async blob(ref: 'HEAD' | 'INDEX', rel: string): Promise<string | null> {
    const { code, stdout } = await this.read(['show', `${ref === 'HEAD' ? 'HEAD' : ''}:./${rel}`])
    return code === 0 ? stdout : null
  }

  /** The text as the editor sees it: LF line endings, no BOM. */
  async show(ref: 'HEAD' | 'INDEX', rel: string): Promise<string | null> {
    const raw = await this.blob(ref, rel)
    return raw === null ? null : editorText(raw)
  }

  /** A file as it was in a commit. */
  async showAt(commit: string, rel: string): Promise<string | null> {
    if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new Error('Not a commit.')
    const { code, stdout } = await this.read(['show', `${commit}:./${rel}`])
    return code === 0 ? editorText(stdout) : null
  }

  async commitOf(ref: string): Promise<string | null> {
    const { code, stdout } = await this.read(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
    return code === 0 ? stdout.trim() : null
  }

  /** Of a local branch, or a remote one like origin/main. */
  async branchCommit(name: string): Promise<string | null> {
    // As git itself limits names; anything else would be read as an expression.
    if (typeof name !== 'string' || !name || /[\s~^:?*[\\]|\.\.|@\{|^-/.test(name)) return null
    return (await this.commitOf(`refs/heads/${name}`)) ?? (await this.commitOf(`refs/remotes/${name}`))
  }

  async emptyTree(): Promise<string> {
    return (await this.raw(['hash-object', '-t', 'tree', '--stdin'], { cwd: this.root, input: '' })).toString().trim()
  }

  async allBranches(): Promise<string[]> {
    const out = await this.must(this.read(['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']))
    return out
      .split(/\r?\n/)
      .filter((ref) => ref && !ref.endsWith('/HEAD'))
      .map((ref) => ref.replace(/^refs\/(heads|remotes)\//, ''))
  }

  /** origin's main branch, as origin/main. */
  async defaultRemoteBranch(): Promise<string | null> {
    const { code, stdout } = await this.read(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
    return code === 0 ? stdout.trim() : null
  }

  /** Replaces a file's staged content, keeping its line endings, BOM and mode. `expected` is the text it replaces. */
  async writeIndex(rel: string, expected: string, text: string): Promise<void> {
    const raw = await this.blob('INDEX', rel)
    if (raw === null || editorText(raw) !== expected) throw new Error('The staged version changed. Try again.')
    if (raw.includes('\uFFFD')) throw new Error('The staged version is not UTF-8 text. Stage the whole file instead.')
    // Writing it back with one kind of ending would stage every line.
    if (/\r\n/.test(raw) && /(^|[^\r])\n/.test(raw)) throw new Error('This file mixes line endings. Stage the whole file instead.')
    const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : ''
    const eol = raw.includes('\r\n') ? '\r\n' : '\n'
    const entry = await this.must(this.read(['--literal-pathspecs', 'ls-files', '-s', '-z', '--full-name', '--', rel]))
    const [, mode, path] = /^(\d+) .*?\t([^\0]+)/s.exec(entry)!
    // --no-filters: this text is already in the form git stores.
    const hash = ['hash-object', '-w', '--no-filters', '--stdin']
    const sha = (await this.must(this.change(hash, bom + text.replaceAll('\n', eol)))).trim()
    await this.must(this.change(['update-index', '--cacheinfo', `${mode},${sha},${path}`]))
  }

  /** Empty for a file git does not track. */
  async blame(rel: string): Promise<BlameLine[]> {
    const { code, stdout } = await this.read(['blame', '--porcelain', '--', rel])
    return code === 0 ? parseBlamePorcelain(stdout) : []
  }

  async history(count: number): Promise<Commit[]> {
    const { code, stdout, stderr } = await this.read(['log', '-z', '--no-show-signature', `--max-count=${Math.max(1, Math.trunc(count))}`, `--format=${LOG_FORMAT}`])
    if (code === 0) return parseLog(stdout)
    if (/does not have any commits yet/.test(stderr)) return []
    throw new Error(stderr.trim())
  }

  // Literal, so [id].tsx is a name and not a pattern. Not set globally: it breaks `git stash -u`.
  // Paths go through stdin: thousands of them do not fit on a Windows command line.
  async stage(paths: string[]): Promise<void> {
    const args = ['--literal-pathspecs', 'add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul']
    await this.must(this.change(args, paths.join('\0')))
  }

  async unstage(paths: string[]): Promise<void> {
    // reset, not restore: restore needs a first commit to exist.
    const args = ['--literal-pathspecs', 'reset', '-q', '--pathspec-from-file=-', '--pathspec-file-nul']
    await this.must(this.change(args, paths.join('\0')))
  }

  commit(message: string): Promise<GitResult> {
    return this.report(this.change(['commit', '-F', '-'], message))
  }

  async branches(): Promise<{ name: string; current: boolean }[]> {
    const out = await this.must(this.read(['branch', '--format=%(HEAD)%(refname:short)']))
    return out
      .split(/\r?\n/)
      // A detached HEAD is listed as "*(HEAD detached at ...)".
      .filter((line) => line && !line.startsWith('*('))
      .map((line) => ({ name: line.slice(1), current: line.startsWith('*') }))
  }

  async checkout(name: string, create: boolean): Promise<GitResult> {
    if (name.startsWith('-')) return { ok: false, code: 'failed', output: `${name} is not a valid branch name` }
    return this.report(this.change(['switch', ...(create ? ['-c'] : []), name]))
  }

  /** Off the local base, or origin's when there is no local one. */
  async start(branch: string, base: string): Promise<GitResult> {
    const bad = [branch, base].find((name) => name.startsWith('-'))
    if (bad) return { ok: false, code: 'failed', output: `${bad} is not a valid branch name` }
    const local = await this.read(['rev-parse', '--verify', '--quiet', `refs/heads/${base}`])
    return this.report(this.change(['switch', '-c', branch, '--no-track', local.code === 0 ? base : `origin/${base}`]))
  }

  private async has(ref: string): Promise<boolean> {
    return (await this.read(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).code === 0
  }

  /** Whether origin has every commit of `ref`. */
  async isPublished(ref = 'HEAD'): Promise<boolean> {
    return (await this.must(this.read(['rev-list', '--count', ref, '--not', '--remotes=origin']))).trim() === '0'
  }

  /**
   * Makes a branch on origin, and here, without switching to it. It starts where origin has the first of `bases` that is
   * there, so nothing unpublished goes along. Says what was done, or null when origin has the branch already.
   */
  async addToOrigin(name: string, bases: string[]): Promise<string | null> {
    if (name.startsWith('-')) throw new Error(`${name} is not a valid branch name`)
    if (await this.has(`refs/remotes/origin/${name}`)) return null
    const local = await this.has(`refs/heads/${name}`)
    if (local && !(await this.isPublished(`refs/heads/${name}`))) {
      throw new Error(`${name} has commits that are not on GitHub. Switch to it and use Publish Branch.`)
    }
    const main = (await this.read(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])).stdout.trim().replace(/^origin\//, '')
    let from = local ? `refs/heads/${name}` : undefined
    for (const base of [...bases, main, 'main', 'master']) {
      if (!from && base && (await this.has(`refs/remotes/origin/${base}`))) from = `refs/remotes/origin/${base}`
    }
    if (!from) throw new Error(`GitHub has no branch that ${name} could start from. Publish one first.`)
    // The lease: only if origin has no such branch, whatever was last fetched. A push would move one that is there.
    const pushed = await this.change(['push', `--force-with-lease=refs/heads/${name}:`, 'origin', `${from}:refs/heads/${name}`], undefined, true)
    if (/stale info/.test(pushed.stderr)) return null
    await this.must(Promise.resolve(pushed))
    await this.must(this.change(local ? ['branch', `--set-upstream-to=origin/${name}`, name] : ['branch', '--track', name, `origin/${name}`]))
    return local ? `${name} is on GitHub now.` : `${name} was created on GitHub, from ${from.replace('refs/remotes/origin/', '')}.`
  }

  /** Whether tracked files have no uncommitted changes. */
  async isClean(): Promise<boolean> {
    return (await this.must(this.read(['status', '--porcelain', '--untracked-files=no']))).trim() === ''
  }

  private async currentBranch(): Promise<string> {
    return (await this.read(['branch', '--show-current'])).stdout.trim()
  }

  /** Where the current branch is pushed to. */
  async upstream(): Promise<{ remote: string; branch: string } | null> {
    const branch = await this.currentBranch()
    if (!branch) return null
    const format = '--format=%(upstream:remotename)%0a%(upstream:remoteref)'
    const [remote, ref] = (await this.must(this.read(['for-each-ref', format, `refs/heads/${branch}`]))).split(/\r?\n/)
    return remote && ref ? { remote, branch: ref.replace('refs/heads/', '') } : null
  }

  /** The subjects of the commits that are here and not on `base`, newest first; as origin has it, if it does. */
  async subjects(base: string): Promise<string[]> {
    const refs = [`refs/remotes/origin/${base}`, `refs/heads/${base}`]
    const found = await Promise.all(refs.map((ref) => this.read(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])))
    const commit = found.find((r) => r.code === 0)?.stdout.trim()
    if (!commit) throw new Error(`There is no branch ${base} here.`)
    return (await this.must(this.read(['log', '--format=%s', '-n', '50', `${commit}..HEAD`, '--']))).split(/\r?\n/).filter(Boolean)
  }

  async cannotFinish(target: string): Promise<string | null> {
    const branch = await this.currentBranch()
    if (!branch) return 'You are not on a branch.'
    if (branch === target) return `You are already on ${target}.`
    if (target.startsWith('-')) return `${target} is not a valid branch name`
    return (await this.isClean()) ? null : 'Commit or stash your changes first.'
  }

  /** Merges the current branch into `target` and stays there. If that fails, everything is as before. */
  async finish(target: string): Promise<GitResult> {
    const problem = await this.cannotFinish(target)
    if (problem) return { ok: false, code: 'failed', output: problem }
    const branch = await this.currentBranch()
    const switched = await this.report(this.change(['switch', target]))
    if (!switched.ok) {
      // A failing hook reports an error after the switch was made.
      if ((await this.currentBranch()) !== branch) await this.change(['switch', branch])
      return switched
    }
    const merged = await this.report(this.change(['merge', '--no-ff', '-m', `Merge branch '${branch}' into ${target}`, `refs/heads/${branch}`]))
    if (merged.ok) return merged
    const conflicts = (await this.read(['diff', '--name-only', '--diff-filter=U', '-z'])).stdout.split('\0').filter(Boolean)
    await this.change(['merge', '--abort'])
    const back = await this.report(this.change(['switch', branch]))
    if (!back.ok && (await this.currentBranch()) !== branch) return { ...back, output: `${merged.output}\nYou are now on ${target}: ${back.output}` }
    if (conflicts.length === 0) return merged
    const output = `Merging ${branch} into ${target} conflicts in: ${conflicts.join(', ')}. Nothing was changed. Merge ${target} into ${branch} first.`
    return { ok: false, code: 'failed', output }
  }

  /** Stops a pull or push that is waiting on a dead network or an unanswered sign-in. */
  cancel(): void {
    if (this.network) killTree(this.network)
  }

  pull(): Promise<GitResult> {
    return this.report(this.change(['pull'], undefined, true))
  }

  async push(setUpstream: boolean): Promise<GitResult> {
    if (!setUpstream) return this.report(this.change(['push'], undefined, true))
    const remotes = (await this.must(this.read(['remote']))).split(/\r?\n/).filter(Boolean)
    const remote = remotes.includes('origin') ? 'origin' : remotes[0]
    if (!remote) return { ok: false, code: 'failed', output: 'This repository has no remote to publish to.' }
    return this.report(this.change(['push', '-u', remote, 'HEAD'], undefined, true))
  }

  stash(action: 'push' | 'pop'): Promise<GitResult> {
    return this.report(this.change(action === 'push' ? ['stash', 'push', '-u'] : ['stash', 'pop']))
  }
}
