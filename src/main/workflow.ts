import { realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { dialog } from 'electron'
import type { GitResult } from '../shared/api'
import { branchOf, type Flow, parseFlow, type Step, stepsFor, WORKFLOW_FILE } from '../shared/workflow'
import * as files from './fs'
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
  const passed = await passSteps(ctx, flow ? stepsFor(flow, 'push') : [])
  return passed.stop ?? withWarnings(await gitOf(ctx).push(setUpstream), passed.warnings)
}

async function finish(ctx: WindowContext, target: string): Promise<GitResult> {
  const git = gitOf(ctx)
  const problem = await git.cannotFinish(target)
  if (problem) return { ok: false, code: 'failed', output: problem }
  const flow = await loadFlow(ctx)
  const { branch } = (await git.status())!
  const answer = await ask(
    ctx, `Merge ${branch} into ${target}?`, ['Merge', 'Cancel'], 'This happens on your computer. Nothing is pushed.'
  )
  if (answer !== 0) return CANCELLED
  const passed = await passSteps(ctx, flow ? stepsFor(flow, 'merge', target) : [])
  const stop = passed.stop ?? (await switchedFrom(ctx, branch))
  if (stop) return stop
  if (!(await git.isClean())) return { ok: false, code: 'failed', output: 'The steps changed files. Commit them, then finish again.' }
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
  handle('workflow:start', (ctx, branch: string, base: string) => gitOf(ctx).start(branch, base))
  handle('workflow:finish', (ctx, target: string) => finish(ctx, target))
}
