import type { GitResult, GitStatus } from '../shared/api'
import { parseStatusV2 } from './git-parse'
import { execHost, type ExecResult } from './spawn'

const ENV = {
  // Messages are matched below, so they must not be translated.
  LC_ALL: 'C.UTF-8',
  // Nobody can see an editor git opens; take its default message instead.
  GIT_EDITOR: 'true'
}

export class Git {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private root: string,
    private log: (text: string) => void
  ) {}

  private read(args: string[]): Promise<ExecResult> {
    return execHost('git', ['--no-optional-locks', ...args], { cwd: this.root, env: ENV })
  }

  /** Commands that change the repo run one at a time, or they fight over git's index lock. */
  private change(args: string[], input?: string): Promise<ExecResult> {
    const run = async () => {
      this.log(`> git ${args.join(' ')}`)
      const result = await execHost('git', args, { cwd: this.root, env: ENV, input })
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
    return { ok: false, code: output.includes('has no upstream branch') ? 'noUpstream' : 'failed', output }
  }

  async status(): Promise<GitStatus | null> {
    const [status, prefix] = await Promise.all([
      this.read(['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all']),
      this.read(['rev-parse', '--show-prefix'])
    ])
    if (status.code !== 0 && status.stderr.includes('not a git repository')) return null
    return parseStatusV2(await this.must(Promise.resolve(status)), prefix.stdout.trim())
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

  pull(): Promise<GitResult> {
    return this.report(this.change(['pull']))
  }

  async push(setUpstream: boolean): Promise<GitResult> {
    if (!setUpstream) return this.report(this.change(['push']))
    const remotes = (await this.must(this.read(['remote']))).split(/\r?\n/).filter(Boolean)
    const remote = remotes.includes('origin') ? 'origin' : remotes[0]
    if (!remote) return { ok: false, code: 'failed', output: 'This repository has no remote to publish to.' }
    return this.report(this.change(['push', '-u', remote, 'HEAD']))
  }

  stash(action: 'push' | 'pop'): Promise<GitResult> {
    return this.report(this.change(action === 'push' ? ['stash', 'push', '-u'] : ['stash', 'pop']))
  }
}
