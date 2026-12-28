import { toast } from '../ui/toast'
import { branchOf, type Flow, matches, startsFrom, targetsOf, WORKFLOW_FILE } from '../../shared/workflow'
import { open } from '../editor/actions'
import { onDocEvent } from '../editor/models'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { report } from '../scm/git'
import { useStore } from '../store'

export const openWorkflow = (): void => open({ kind: 'workflow', path: WORKFLOW_FILE })

/** Branches added on the canvas that are not on GitHub yet, and whether the owner gave them a name. */
const added = new Map<string, boolean>()
let naming = false

export const noteAdded = (name: string): void => void added.set(name, false)
export function noteRenamed(from: string, to: string): void {
  if (added.delete(from)) added.set(to, true)
}
/** While a name is being typed, an autosave must not make a branch of half of it. */
export function setNaming(on: boolean): void {
  naming = on
  if (!on && !useStore.getState().dirty.includes(WORKFLOW_FILE)) void createAdded()
}

async function createAdded(): Promise<void> {
  const names = [...added].filter(([name, named]) => named && !name.includes('*')).map(([name]) => name)
  if (names.length === 0) return
  // After a failure they are tried again with the next save.
  if (await report('Create branch', () => window.meicode.workflow.addBranches(names))) names.forEach((name) => added.delete(name))
}

onDocEvent((e) => {
  if (e.type === 'save' && e.doc === WORKFLOW_FILE && !(e.auto && naming)) void createAdded()
})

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
  const bases = startsFrom(flow, pattern, (await window.meicode.git.branches()).map((b) => b.name))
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
  if (targets.length === 0) {
    const patterns = targetsOf(flow, entry.name)
    return void toast(
      patterns.length > 0
        ? `There is no ${patterns.join(' or ')} branch yet for ${branch} to go into. Start one first.`
        : `The workflow does not say where ${branch} goes.`
    )
  }
  choose(`Merge ${branch} into`, targets, (target) => void report('Finish', () => window.meicode.workflow.finish(target)))
}
