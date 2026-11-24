import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { dialog } from 'electron'
import type { GitResult } from '../shared/api'
import { branchOf, type Flow, parseFlow, WORKFLOW_FILE } from '../shared/workflow'
import * as files from './fs'
import { gitOf, handle, rootOf } from './ipc'
import type { WindowContext } from './windows'

const CANCELLED: GitResult = { ok: false, code: 'cancelled', output: '' }

/** Returns the index of the chosen button; the last one is Cancel. */
export async function ask(ctx: WindowContext, message: string, buttons: string[], detail?: string): Promise<number> {
  const cancelId = buttons.length - 1
  return (await dialog.showMessageBox(ctx.win, { type: 'warning', message, detail, buttons, cancelId, noLink: true })).response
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

export async function commit(ctx: WindowContext, message: string): Promise<GitResult> {
  const flow = await flowOrAsk(ctx)
  if (flow === 'cancelled') return CANCELLED
  const status = await gitOf(ctx).status()
  if (flow && status?.head && status.branch && branchOf(flow, status.branch)?.protected) {
    const question = `${status.branch} is protected. Commit straight onto it?`
    if ((await ask(ctx, question, ['Commit Anyway', 'Cancel'])) !== 0) return CANCELLED
  }
  return gitOf(ctx).commit(message)
}

async function finish(ctx: WindowContext, target: string): Promise<GitResult> {
  const git = gitOf(ctx)
  const problem = await git.cannotFinish(target)
  if (problem) return { ok: false, code: 'failed', output: problem }
  const { branch } = (await git.status())!
  const answer = await ask(
    ctx, `Merge ${branch} into ${target}?`, ['Merge', 'Cancel'], 'This happens on your computer. Nothing is pushed.'
  )
  return answer === 0 ? git.finish(target) : CANCELLED
}

export function registerWorkflowIpc(): void {
  handle('workflow:load', async (ctx) => {
    const { root } = await gitOf(ctx).identity()
    return { flow: await flowIn(root), editable: root === realpathSync.native(rootOf(ctx)) }
  })
  handle('workflow:start', (ctx, branch: string, base: string) => gitOf(ctx).start(branch, base))
  handle('workflow:finish', (ctx, target: string) => finish(ctx, target))
}
