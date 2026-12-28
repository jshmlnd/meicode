import { toast } from '../ui/toast'
import type { Version } from '../../shared/api'
import { baseName, open } from '../editor/actions'
import { isDirty } from '../editor/models'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { useStore } from '../store'

/** Today by its time, else with the day. */
export function when(time: number, now = Date.now()): string {
  const date = new Date(time)
  const clock = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  if (date.toDateString() === new Date(now).toDateString()) return clock
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })}, ${clock}`
}

export const LABELS: Record<Version['source'], string> = { before: 'Before', save: 'Saved', auto: 'Autosaved', agent: 'Agent', restore: 'Restored' }

export const openVersion = (path: string, { id, time }: Version): void =>
  open({ kind: 'diff', path, staged: false, version: { id, time } })

/** The present state is kept first, so this can be undone. */
export async function restoreVersion(path: string, id: number): Promise<boolean> {
  // What was typed is nowhere else.
  if (isDirty(path)) {
    toast(`${baseName(path)} has unsaved edits. Save or undo them first.`)
    return false
  }
  try {
    await window.meicode.history.restore(path, id)
    return true
  } catch (e) {
    toast('Could not restore it', { description: errorText(e) })
    return false
  }
}

export function showHistory(path: string): void {
  open({ kind: 'file', path })
  useStore.getState().showRight('history')
}

export async function pickDeleted(): Promise<void> {
  const { history } = window.meicode
  try {
    const gone = await history.gone()
    if (gone.length === 0) return void toast('No deleted file here has a history.')
    pick(
      'Bring back which file?',
      gone.map(({ path, time }) => ({
        label: path,
        detail: when(time),
        run: () =>
          void history
            .list(path)
            .then(async ({ versions: [newest] }) => {
              if (newest && (await restoreVersion(path, newest.id))) open({ kind: 'file', path })
            })
            .catch((e: unknown) => toast('Could not restore it', { description: errorText(e) }))
      }))
    )
  } catch (e) {
    toast('Could not list deleted files', { description: errorText(e) })
  }
}

export async function clearHistory(): Promise<void> {
  const question = 'Delete the history of every file, in every folder? This cannot be undone.'
  if ((await window.meicode.workspace.ask(question, ['Delete All', 'Cancel'])) !== 0) return
  await window.meicode.history.clear().catch((e) => toast('Could not delete the history', { description: errorText(e) }))
}
