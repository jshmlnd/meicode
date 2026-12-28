import { toast } from '../ui/toast'
import { isDirty } from '../editor/models'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { loadChanges, useAgent } from './state'

const refresh = async () => {
  const { changes } = useAgent.getState()
  if (changes) await loadChanges(changes.checkpoint)
}

const attempt = async (what: string, run: () => Promise<void>) => {
  try {
    await run()
    return true
  } catch (e) {
    toast(`Could not ${what}`, { description: errorText(e) })
    return false
  }
}

/** False if it was called off or failed. */
export async function restore(checkpoint: string): Promise<boolean> {
  const { agent, workspace } = window.meicode
  const busy = () => useAgent.getState().running && !!toast('Stop the agent first.')
  if (busy()) return false
  const question =
    'Put every file back to how it was before this run?\n\nYour own changes since then are taken back too. Ignored files and git commits stay.'
  if ((await workspace.ask(question, ['Restore', 'Cancel'])) !== 0 || busy()) return false
  const done = await attempt('restore', async () => {
    const left = await agent.restore(checkpoint)
    if (left.length > 0) toast(`Could not restore: ${left.slice(0, 10).join(', ')}${left.length > 10 ? ` and ${left.length - 10} more` : ''}`)
    else toast('The files are as they were.')
  })
  await refresh()
  return done
}

export async function revert(checkpoint: string, path: string): Promise<void> {
  if (useAgent.getState().running) return void toast('Stop the agent first.')
  if (isDirty(path)) return void toast(`Save or undo your edits in ${path} first.`)
  await attempt(`revert ${path}`, () => window.meicode.agent.revert(checkpoint, path))
  await refresh()
}

export async function pickCheckpoint(): Promise<void> {
  await attempt('list the checkpoints', async () => {
    const list = await window.meicode.agent.checkpoints()
    if (list.length === 0) return void toast('There are no checkpoints here.')
    pick(
      'Put every file back to how it was at',
      list.map(({ id, time }) => ({ label: new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) + `.${String(time % 1000).padStart(3, '0')}`, run: () => void restore(id) }))
    )
  })
}

export async function forgetCommand(): Promise<void> {
  const { agent } = window.meicode
  await attempt('list the allowed commands', async () => {
    const list = await agent.allowed()
    if (list.length === 0) return void toast('The agent asks before every command here.')
    pick(
      'Ask again before this command',
      list.map((command) => ({ label: command, run: () => void attempt('forget it', () => agent.forget(command)) }))
    )
  })
}
