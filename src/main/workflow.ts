import { realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { dialog } from 'electron'
import type { GitResult } from '../shared/api'
import type { NewPull, PullDraft } from '../shared/github'
import { branchOf, type Flow, leadsTo, parseFlow, type Step, stepsFor, targetsOf, WORKFLOW_FILE } from '../shared/workflow'
import * as files from './fs'
import { github, repoOn, requireRepo, signedIn } from './github'
import { gitOf, handle, rootOf } from './ipc'
import { repoOf, store } from './notes'
import { restage, runInTerminal } from './steps'
import type { WindowContext } from './windows'

const CANCELLED: GitResult = { ok: false, code: 'cancelled', output: '' }

/** Returns the index of the chosen button; the last one is Cancel. */
export async function ask(ctx: WindowContext, message: string, buttons: string[], detail?: string, defaultId = 0): Promise<number> {
  const cancelId = buttons.length - 1
  const options = { type: 'warning', message, detail, buttons, cancelId, defaultId, noLink: true } as const
  return (await dialog.showMessageBox(ctx.win, options)).response
}

async function flowIn(top: string): Promise<Flow | null> {
  const content = await files.readFile(join(top, WORKFLOW_FILE)).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null
    throw e
  })
  if (!content) return null
  try {
    if (content.kind !== 'text') throw new Error('It is not a text file')
    return parseFlow(content.text)
  } catch (e) {
    throw new Error(`The workflow file cannot be read. ${(e as Error).message}`)
  }
}

/** The saved workflow of the window's repo, or null without one. Throws on a broken file. */
export const loadFlow = async (ctx: WindowContext): Promise<Flow | null> => flowIn((await gitOf(ctx).identity()).root)

/** A broken workflow must not lock anyone out of committing. */
async function flowOrAsk(ctx: WindowContext): Promise<Flow | null | 'cancelled'> {
  try {
    return await loadFlow(ctx)
  } catch (e) {
    return (await ask(ctx, (e as Error).message, ['Continue Without It', 'Cancel'])) === 0 ? null : 'cancelled'
  }
}

/** A repo's commands come from whoever wrote it, so each one is approved once on this computer. */
async function unapproved(ctx: WindowContext, commands: string[]): Promise<{ list: string[]; approve: () => void }> {
  try {
    const repo = (await repoOf(ctx))!
    const list = store().unapproved(repo, commands)
    return { list, approve: () => store().approve(repo, list) }
  } catch {
    // Without a database nothing is approved, and nothing can be remembered.
    return { list: commands, approve: () => {} }
  }
}

/** What the editor saved while steps run: that is the owner's typing, not a formatter's work. */
const savedSets = new Set<Set<string>>()
export const noteSave = (abs: string): void => savedSets.forEach((saved) => saved.add(abs.toLowerCase()))

/** Runs the steps of a git action. `stop` ends the action. With `stage`, what steps changed in staged files is staged. */
async function passSteps(
  ctx: WindowContext,
  steps: Step[],
  stage = false
): Promise<{ stop?: GitResult; warnings?: string[] }> {
  if (steps.length === 0) return {}
  const git = gitOf(ctx)
  const { root } = await git.identity()
  // cmd cannot work in such a folder: it would run the commands in C:\Windows.
  if (root.startsWith('\\\\')) {
    const answer = await ask(ctx, 'Workflow steps cannot run in a network folder.', ['Continue Without Steps', 'Cancel'])
    return answer === 0 ? {} : { stop: CANCELLED }
  }
  const { list, approve } = await unapproved(ctx, [...new Set(steps.map((s) => s.run))])
  if (list.length > 0) {
    const buttons = ['Run', 'Continue Without Steps', 'Cancel']
    const answer = await ask(ctx, "This repository's workflow wants to run commands.", buttons, list.join('\n'), 2)
    if (answer === 1) return {}
    if (answer !== 0) return { stop: CANCELLED }
    approve()
  }
  const before = (await git.status())?.files ?? []
  const saved = new Set<string>()
  savedSets.add(saved)
  const afterStep = async () => {
    if (!stage) return
    const changed = restage(before, (await git.status())?.files ?? [])
    const own = changed.filter((path) => !saved.has(resolve(rootOf(ctx), path).toLowerCase()))
    if (own.length > 0) await git.stage(own)
  }
  const { outcome, warnings } = await runInTerminal(ctx, root, steps, afterStep).finally(() => savedSets.delete(saved))
  if (outcome === 'cancelled') return { stop: CANCELLED }
  if (outcome !== 'ok') return { stop: { ok: false, code: 'failed', output: `Required step failed: ${outcome.failed}` } }
  return { warnings: warnings.map((w) => `Step failed: ${w}`) }
}

/** Questions and steps take time; by then another branch may be checked out. */
async function switchedFrom(ctx: WindowContext, branch: string | null | undefined): Promise<GitResult | null> {
  const now = (await gitOf(ctx).status())?.branch
  if (now === branch) return null
  return { ok: false, code: 'failed', output: `You switched to ${now ?? 'another commit'} meanwhile. Try again.` }
}

export async function commit(ctx: WindowContext, message: string): Promise<GitResult> {
  const flow = await flowOrAsk(ctx)
  if (flow === 'cancelled') return CANCELLED
  const status = await gitOf(ctx).status()
  if (flow && status?.head && status.branch && branchOf(flow, status.branch)?.protected) {
    const question = `${status.branch} is protected. Commit straight onto it?`
    if ((await ask(ctx, question, ['Commit Anyway', 'Cancel'])) !== 0) return CANCELLED
  }
  const git = gitOf(ctx)
  const passed = await passSteps(ctx, flow ? stepsFor(flow, 'commit') : [], true)
  const stop = passed.stop ?? (await switchedFrom(ctx, status?.branch))
  return stop ?? withWarnings(await git.commit(message), passed.warnings)
}

const withWarnings = (result: GitResult, warnings: string[] = []): GitResult => (result.ok ? { ...result, warnings } : result)

export async function push(ctx: WindowContext, setUpstream: boolean): Promise<GitResult> {
  const flow = await flowOrAsk(ctx)
  if (flow === 'cancelled') return CANCELLED
  const branch = (await gitOf(ctx).status())?.branch
  const passed = await passSteps(ctx, flow ? stepsFor(flow, 'push') : [])
  // Otherwise what is there now would be published.
  const stop = passed.stop ?? (await switchedFrom(ctx, branch))
  return stop ?? withWarnings(await gitOf(ctx).push(setUpstream), passed.warnings)
}

const failed = (output: string): GitResult => ({ ok: false, code: 'failed', output })

/** A branch that was just made and switched to goes to GitHub too. It is there already here, so a failure is only told. */
async function toGitHub(ctx: WindowContext, made: GitResult): Promise<GitResult> {
  if (!made.ok || !(await repoOn(ctx))) return made
  const git = gitOf(ctx)
  const status = await git.status()
  if (!status?.head || !status.branch) return made
  // Commits GitHub does not have yet pass the push steps, like in any push.
  const pushed = (await git.isPublished()) ? await git.push(true) : await push(ctx, true)
  if (pushed.ok) return { ...made, warnings: [...(pushed.warnings ?? []), `${status.branch} was created on GitHub too.`] }
  const why = pushed.code === 'cancelled' ? '' : ` ${pushed.output.split('\n').slice(-3).join('\n')}`
  return { ...made, warnings: [`${status.branch} is only on this computer. Use Publish Branch in Source Control to put it on GitHub.${why}`] }
}

export async function checkout(ctx: WindowContext, name: string, create: boolean): Promise<GitResult> {
  const done = await gitOf(ctx).checkout(name, create)
  return create ? toGitHub(ctx, done) : done
}

/** Branches that were added to the saved workflow are made on GitHub, and here. */
async function addBranches(ctx: WindowContext, names: string[]): Promise<GitResult> {
  const flow = await loadFlow(ctx)
  if (!flow || !(await repoOn(ctx))) return { ok: true, output: '' }
  const [said, wrong]: [string[], string[]] = [[], []]
  for (const { name } of flow.branches.filter((b) => names.includes(b.name) && !b.name.includes('*'))) {
    try {
      const done = await gitOf(ctx).addToOrigin(name, leadsTo(flow, name))
      if (done) said.push(done)
    } catch (e) {
      wrong.push((e as Error).message)
    }
  }
  return wrong.length > 0 ? failed([...said, ...wrong].join('\n')) : { ok: true, output: '', warnings: said }
}

/** What a pull request of the current branch into `base` could say. */
async function pullText(ctx: WindowContext, branch: string, base: string): Promise<{ title: string; body: string }> {
  const subjects = await gitOf(ctx).subjects(base).catch((): string[] => [])
  if (subjects.length === 1) return { title: subjects[0]!, body: '' }
  return { title: branch, body: subjects.map((s) => `- ${s}`).join('\n') }
}

async function draftPull(ctx: WindowContext): Promise<PullDraft> {
  const repo = await requireRepo(ctx)
  const git = gitOf(ctx)
  const [status, branches, flow, usual] = await Promise.all([
    git.status(), git.branches(), loadFlow(ctx).catch(() => null), github.defaultBranch(repo)
  ])
  const branch = status?.branch
  if (!branch) throw new Error('You are not on a branch.')
  const entry = flow && branchOf(flow, branch)
  const targets = entry ? targetsOf(flow, entry.name).filter((t) => !t.includes('*')) : []
  const bases = [...new Set([...targets, usual, ...branches.map((b) => b.name)])].filter((b) => b && b !== branch)
  const base = bases[0] ?? ''
  return { ...(await pullText(ctx, branch, base)), base, bases }
}

/** Pushes the current branch, with the push steps, and opens a pull request of it; or finds the one that is open. */
async function openPull(ctx: WindowContext, p: NewPull): Promise<GitResult> {
  const repo = await requireRepo(ctx)
  const git = gitOf(ctx)
  const branch = (await git.status())?.branch
  if (!branch) return failed('You are not on a branch.')
  if (branch === p.base) return failed(`You are on ${p.base}.`)
  if (!p.title.trim()) return failed('A pull request needs a title.')
  const before = await git.upstream()
  if (before?.branch === p.base || before?.remote === '.') {
    return failed(`${branch} follows ${before.branch}, so a push would go there. Run "Git: Publish Branch" first.`)
  }
  if (before && before.remote !== 'origin') return failed(`${branch} is pushed to ${before.remote}, not to origin.`)
  const open = (await github.pulls(repo, before?.branch ?? branch)).find((other) => other.base === p.base)
  // It may just not have been fetched; GitHub says if it is not there.
  const subjects = await git.subjects(p.base).catch(() => null)
  if (subjects?.length === 0) return failed(`${branch} has nothing that is not on ${p.base}.`)
  const pushed = await push(ctx, !before)
  if (!pushed.ok) return pushed
  const switched = await switchedFrom(ctx, branch)
  if (switched) return switched
  if (open) return { ...pushed, url: open.url }
  try {
    const head = (await git.upstream())?.branch ?? branch
    return { ...pushed, url: (await github.createPull(repo, { ...p, title: p.title.trim(), head })).url }
  } catch (e) {
    return failed(`${branch} was pushed, but no pull request was opened. ${(e as Error).message}`)
  }
}

async function finish(ctx: WindowContext, target: string): Promise<GitResult> {
  const git = gitOf(ctx)
  const problem = await git.cannotFinish(target)
  if (problem) return failed(problem)
  const flow = await loadFlow(ctx)
  const { branch } = (await git.status())!
  const canPull = signedIn() && (await repoOn(ctx)) !== null
  const answer = canPull
    ? await ask(
        ctx, `Finish ${branch} into ${target}?`, ['Open Pull Request', 'Merge Here', 'Cancel'],
        'A pull request pushes the branch to GitHub. Merging happens on your computer, and nothing is pushed.'
      )
    : (await ask(ctx, `Merge ${branch} into ${target}?`, ['Merge', 'Cancel'], 'This happens on your computer. Nothing is pushed.')) + 1
  if (answer === 2) return CANCELLED
  const passed = await passSteps(ctx, flow ? stepsFor(flow, 'merge', target) : [])
  const stop = passed.stop ?? (await switchedFrom(ctx, branch))
  if (stop) return stop
  if (!(await git.isClean())) return failed('The steps changed files. Commit them, then finish again.')
  if (answer === 0) {
    const opened = await openPull(ctx, { ...(await pullText(ctx, branch!, target)), base: target, draft: false })
    return opened.ok ? { ...opened, warnings: [...(passed.warnings ?? []), ...(opened.warnings ?? [])] } : opened
  }
  return withWarnings(await git.finish(target), passed.warnings)
}

export function registerWorkflowIpc(): void {
  handle('workflow:load', async (ctx) => {
    const { root } = await gitOf(ctx).identity()
    const editable = root === realpathSync.native(rootOf(ctx))
    return flowIn(root).then(
      (flow) => ({ flow, problem: null, editable }),
      (e: Error) => ({ flow: null, problem: e.message, editable })
    )
  })
  handle('workflow:start', async (ctx, branch: string, base: string) => toGitHub(ctx, await gitOf(ctx).start(branch, base)))
  handle('workflow:addBranches', addBranches)
  handle('github:draftPull', (ctx) => draftPull(ctx))
  handle('github:createPull', (ctx, p: NewPull) => openPull(ctx, p))
  handle('workflow:finish', (ctx, target: string) => finish(ctx, target))
}
