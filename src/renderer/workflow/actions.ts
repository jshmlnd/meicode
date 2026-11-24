import { toast } from 'zjkm-ui/toaster'
import { basesOf, branchOf, type Flow, matches, targetsOf, WORKFLOW_FILE } from '../../shared/workflow'
import { open } from '../editor/actions'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { report } from '../scm/git'
import { useStore } from '../store'

export const openWorkflow = (): void => open({ kind: 'workflow', path: WORKFLOW_FILE })

async function load(): Promise<Flow | null> {
  try {
    const { flow, problem } = await window.meicode.workflow.load()
    if (flow) return flow
    toast(problem ?? 'This repository has no workflow yet.')
    openWorkflow()
    return null
  } catch (e) {
    toast(errorText(e))
    return null
  }
}

/** Patterns become the local branches they match. */
async function existing(names: string[]): Promise<string[]> {
  const local = (await window.meicode.git.branches()).map((b) => b.name)
  return [...new Set(names.flatMap((n) => (n.includes('*') ? local.filter((b) => matches(n, b)) : [n])))]
}

function choose(placeholder: string, options: string[], then: (option: string) => void): void {
  if (options.length === 1) then(options[0]!)
  else pick(placeholder, options.map((label) => ({ label, run: () => then(label) })))
}

export async function startBranch(): Promise<void> {
  const flow = await load()
  if (!flow) return
  const patterns = flow.branches.map((b) => b.name).filter((n) => n.includes('*'))
  if (patterns.length === 0) return void toast('The workflow has no branch patterns to start from.')
  choose('Start which kind of branch?', patterns, (pattern) => void nameBranch(flow, pattern))
}

async function nameBranch(flow: Flow, pattern: string): Promise<void> {
  const bases = await existing(basesOf(flow, pattern))
  if (bases.length === 0) return void toast(`The workflow does not say where ${pattern} starts.`)
  pick(`Type a name for ${pattern}`, [], '', (typed) => {
    const name = pattern.replace('*', typed.replace(/\s+/g, '-'))
    return {
      label: typed ? `Create "${name}"` : 'Type a name first',
      run: () =>
        typed &&
        choose(`Start ${name} from`, bases, (base) => void report('Start', () => window.meicode.workflow.start(name, base)))
    }
  })
}

export async function finishBranch(): Promise<void> {
  const flow = await load()
  if (!flow) return
  const branch = useStore.getState().git?.branch
  if (!branch) return void toast('You are not on a branch.')
  const entry = branchOf(flow, branch)
  if (!entry) return void toast(`${branch} is not in the workflow.`)
  const targets = (await existing(targetsOf(flow, entry.name))).filter((t) => t !== branch)
  if (targets.length === 0) return void toast(`The workflow does not say where ${branch} goes.`)
  choose(`Merge ${branch} into`, targets, (target) => void report('Finish', () => window.meicode.workflow.finish(target)))
}
