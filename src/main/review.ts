import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ReviewDiff, ReviewScope } from '../shared/api'
import { type ReviewFile, skipReason } from '../shared/diff'
import { branchOf, targetsOf } from '../shared/workflow'
import type { Git } from './git'
import { gitOf, handle, rootOf } from './ipc'
import { resolveInWorkspace } from './paths'
import { loadFlow } from './workflow'

const MAX_FILES = 300
const AT_ONCE = 8
const MAX_OUTPUT = 2_000_000
// The owner's settings must not change how it is read.
const DIFF = ['-c', 'diff.suppressBlankEmpty=false', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--ignore-submodules', '--relative', '-M']

/** A copy of git's index that also lists new files, so that they are part of a diff. The real one is not touched. */
async function withNewFiles<T>(git: Git, root: string, gitDir: string, run: (env: Record<string, string>) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'meicode-review-'))
  const env = { GIT_INDEX_FILE: join(dir, 'index') }
  try {
    // Without one, nothing was ever added.
    await copyFile(join(gitDir, 'index'), env.GIT_INDEX_FILE).catch(() => {})
    // A file that cannot be listed must not keep the others out.
    await git.raw(['add', '--intent-to-add', '--ignore-errors', '--', '.'], { cwd: root, env }).catch(() => {})
    return await run(env)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** The names `git diff --name-status -z` lists. */
function changedFiles(output: string): { path: string; oldPath?: string }[] {
  const parts = output.split('\0')
  const files = new Map<string, { path: string; oldPath?: string }>()
  for (let i = 0; i + 1 < parts.length; ) {
    const status = parts[i++]!
    const oldPath = /^[RC]/.test(status) ? parts[i++] : undefined
    const path = parts[i++]!
    // A conflict is listed twice.
    if (!files.has(path)) files.set(path, oldPath === undefined ? { path } : { path, oldPath })
  }
  return [...files.values()]
}

export async function reviewDiff(git: Git, root: string, scope: ReviewScope): Promise<ReviewDiff> {
  const top = await git.topLevel()
  if (!top) throw new Error('This folder is not a git repository.')
  const between = await range(git, root, scope)
  const read = async (env: Record<string, string> = {}): Promise<ReviewFile[]> => {
    const commits = [between.base, ...(between.head ? [between.head] : [])]
    const out = async (args: string[], paths: string[], maxBuffer?: number) =>
      (await git.raw(['--literal-pathspecs', ...DIFF, ...args, ...commits, '--', ...paths], { cwd: root, env, maxBuffer })).toString('utf8')
    const files = changedFiles(await out(['--name-status', '-z'], []))
    const reviewed = files.map((f): ReviewFile => ({ ...f, diff: null, skipped: 'too many files' }))
    let next = 0
    const worker = async () => {
      for (let i = next++; i < Math.min(files.length, MAX_FILES); i = next++) {
        const { path, oldPath } = files[i]!
        const diff = await out(['-U25'], oldPath === undefined ? [path] : [oldPath, path], MAX_OUTPUT).catch(() => null)
        // One file must not end the review of the others.
        const skipped = diff === null ? 'too large, or it cannot be read' : skipReason(path, diff)
        reviewed[i] = { ...files[i]!, diff: skipped ? null : diff, ...(skipped ? { skipped } : {}) }
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, worker))
    return reviewed
  }
  return { ...between, files: between.head ? await read() : await withNewFiles(git, root, top.gitDir, read) }
}

/** What is compared, as commits. Without a head, with the files on disk. */
async function range(git: Git, root: string, scope: ReviewScope): Promise<{ base: string; head: string | null }> {
  if (scope.kind === 'working') return { base: (await git.commitOf('HEAD')) ?? (await git.emptyTree()), head: null }
  const commit = async (name: string): Promise<string> => {
    const found = await git.branchCommit(name)
    if (!found) throw new Error(`There is no branch ${String(name).slice(0, 200)} here.`)
    return found
  }
  const [head, base] = [await commit(scope.branch), await commit(scope.base)]
  const common = await git.raw(['merge-base', base, head], { cwd: root }).catch(() => null)
  if (!common) throw new Error(`${scope.branch} and ${scope.base} have no common history.`)
  const current = (await git.status())?.branch
  return { base: common.toString().trim(), head: scope.branch === current ? null : head }
}

/** `targets`: where the workflow says the branch goes. */
export async function reviewChoices(git: Git, targets: string[] = []): Promise<{ branch: string | null; base: string | null; branches: string[] }> {
  const branch = (await git.status())?.branch ?? null
  const branches = await git.allBranches()
  const usual = await git.defaultRemoteBranch()
  const base = [...targets, usual, 'main', 'master'].find((b) => b && b !== branch && branches.includes(b)) ?? null
  return { branch, base, branches }
}

export function registerReviewIpc(): void {
  handle('review:choices', async (ctx) => {
    const git = gitOf(ctx)
    const flow = await loadFlow(ctx).catch(() => null)
    const branch = (await git.status())?.branch
    const entry = flow && branch ? branchOf(flow, branch) : undefined
    return reviewChoices(git, entry ? targetsOf(flow!, entry.name) : [])
  })
  handle('review:diff', (ctx, scope: ReviewScope) => reviewDiff(gitOf(ctx), rootOf(ctx), scope))
  handle('review:show', (ctx, commit: string, path: string) => {
    resolveInWorkspace(rootOf(ctx), path)
    return gitOf(ctx).showAt(commit, path)
  })
}
