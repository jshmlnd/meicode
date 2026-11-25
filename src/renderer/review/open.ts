import { toast } from 'zjkm-ui/toaster'
import { open, openText } from '../editor/actions'
import { errorText } from '../errors'
import { useStore } from '../store'
import { type Finding, fixText } from './findings'
import { useReview } from './state'

/** Whether what was reviewed is what the files on disk show now. */
export function isHere({ head, branch }: { head: string | null; branch: string | null }, current: string | null | undefined): boolean {
  return head === null || branch === current
}

const here = () => isHere(useReview.getState(), useStore.getState().git?.branch)

export function openFinding({ path, oldPath, line }: Finding): void {
  const { base, head } = useReview.getState()
  if (here()) return openText({ kind: 'file', path }, { line, column: 1 })
  useStore.setState({ revealDiff: { path, line } })
  open({ kind: 'diff', path, staged: true, range: { base, head: head!, oldPath } })
}

/** Hands it to the agent, as an ordinary run. */
export async function fix(f: Finding): Promise<void> {
  if (!here()) return void toast(`Switch to ${useReview.getState().branch} first.`)
  useStore.getState().showRight('agent')
  try {
    const { send } = await import('../agent/run')
    await send(fixText(f), [])
    useReview.setState((s) => ({ findings: s.findings.map((other) => (other.id === f.id ? { ...other, state: 'sent' } : other)) }))
  } catch (e) {
    toast('Could not hand it to the agent', { description: errorText(e) })
  }
}
