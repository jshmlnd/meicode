import { realpathSync } from 'node:fs'
import type { BlameLine, GitResult, GitStatus } from '../shared/api'
import { parseBlamePorcelain, parseStatusV2 } from './git-parse'
import type { ChildProcess } from 'node:child_process'
import { execHost, type ExecResult, killTree } from './spawn'

const ENV = {
  // Messages are matched below, so they must not be translated.
  LC_ALL: 'C.UTF-8',
  // Nobody can see an editor git opens; take its default message instead.
  GIT_EDITOR: 'true'
}

const editorText = (raw: string) => raw.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')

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
    return execHost('git', ['--no-optional-locks', ...args], { cwd: this.root, env: ENV })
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
    return { root: realpathSync.native(top.stdout.trim() || this.root), originId: originId(origin.stdout) }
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
