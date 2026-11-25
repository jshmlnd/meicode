import { toast } from 'zjkm-ui/toaster'
import type { GitFileStatus, GitResult } from '../../shared/api'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { useStore } from '../store'

let running = false
let again = false

/** Re-reads git status. Calls while one is running collapse into a single follow-up. */
export async function refreshGit(): Promise<void> {
  if (running) return void (again = true)
  running = true
  try {
    useStore.setState({ git: await window.meicode.git.status(), gitError: null })
  } catch (e) {
    useStore.setState({ git: null, gitError: errorText(e) })
  } finally {
    running = false
    useStore.setState((s) => ({ gitVersion: s.gitVersion + 1 }))
    if (again) {
      again = false
      void refreshGit()
    }
  }
}

let timer: ReturnType<typeof setTimeout> | undefined
/** Not restarted by later calls, or a steady stream of file changes would put it off forever. */
export function refreshGitSoon(): void {
  timer ??= setTimeout(() => {
    timer = undefined
    void refreshGit()
  }, 300)
}

export const isConflict = (f: GitFileStatus): boolean => f.index === 'U'
export const isStaged = (f: GitFileStatus): boolean => !'.?U'.includes(f.index)
export const isChanged = (f: GitFileStatus): boolean => f.worktree !== '.' && !isConflict(f)

export async function attempt(what: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch (e) {
    toast(`${what} failed`, { description: errorText(e) })
  }
  await refreshGit()
}

/** Runs a command that reports its outcome. Returns whether it worked. */
export async function report(what: string, run: () => Promise<GitResult>): Promise<boolean> {
  // Two at once would commit or merge a branch nobody meant.
  const busy = useStore.getState().gitBusy
  if (busy) {
    toast(`${busy} is still running.`)
    return false
  }
  let ok = false
  useStore.setState({ gitBusy: what })
  try {
    const result = await run()
    ok = result.ok
    useStore.setState({ needsPublish: !result.ok && result.code === 'noUpstream' })
    if (result.ok) {
      result.warnings?.forEach((w) => toast(w))
      // Its place is GitHub, in the owner's browser.
      if (result.url) window.open(result.url)
    }
    else if (result.code !== 'cancelled') {
      toast(result.code === 'noUpstream' ? 'This branch has no upstream yet' : `${what} failed`, {
        description:
          result.code === 'noUpstream'
            ? 'Use Publish Branch in Source Control.'
            : `${result.output.split('\n').slice(-3).join('\n')} (details in Output)`
      })
    }
  } catch (e) {
    toast(`${what} failed`, { description: errorText(e) })
  }
  useStore.setState({ gitBusy: null })
  await refreshGit()
  return ok
}

const api = () => window.meicode.git
export const pull = () => report('Pull', () => api().pull())
export const push = () => report('Push', () => api().push(false))
export const publish = () => report('Publish', () => api().push(true))
export const cancel = () => void api().cancel()
export const stash = () => report('Stash', () => api().stash('push'))
export const popStash = () => report('Pop Stash', () => api().stash('pop'))

export async function pickBranch(): Promise<void> {
  const branches = await api().branches()
  const create = (name: string) => report('Create branch', () => api().checkout(name, true))
  pick(
    'Switch to a branch, or type a new name',
    branches.map((b) => ({
      label: b.name,
      detail: b.current ? 'current' : undefined,
      run: () => void (b.current || report('Switch branch', () => api().checkout(b.name, false)))
    })),
    '',
    (typed) => ({
      label: typed ? `+ Create new branch "${typed}"` : '+ Create new branch…',
      run: () => void (typed ? create(typed) : pickNewBranch())
    })
  )
}

function pickNewBranch(): void {
  pick('Type a name for the new branch', [], '', (typed) => ({
    label: typed ? `Create "${typed}"` : 'Type a name first',
    run: () => void (typed && report('Create branch', () => api().checkout(typed, true)))
  }))
}
