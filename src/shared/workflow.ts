/** A branch, or a pattern of branches: `feature/*`. */
export interface FlowBranch { name: string; protected: boolean; x: number; y: number }
/** Work flows `from` one branch into another. */
export interface FlowEdge { from: string; to: string }
export interface Step { on: 'commit' | 'push' | 'merge'; into?: string; run: string; required: boolean } // into: merge only, a branch's name
export interface Flow { branches: FlowBranch[]; edges: FlowEdge[]; steps: Step[] }

export const WORKFLOW_FILE = '.meicode/workflow.json'
// So the prompt that approves commands always shows all of them.
export const MAX_STEPS = 10
export const MAX_COMMAND = 500
/** Characters that could hide part of a command. */
export const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu

type Json = Record<string, unknown>

function list(raw: Json, key: string): Json[] {
  const value = raw[key] ?? []
  const isObject = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v)
  if (!Array.isArray(value) || !value.every(isObject)) throw new Error(`"${key}" must be a list of objects`)
  return value as Json[]
}

function flag(raw: Json, key: string): boolean {
  const value = raw[key] ?? false
  if (typeof value !== 'boolean') throw new Error(`"${key}" must be true or false`)
  return value
}

const number = (value: unknown, fallback: number) => (Number.isFinite(value) ? (value as number) : fallback)

/** Reads a workflow file, or throws saying what is wrong with it. Keys it does not know are kept. */
export function parseFlow(text: string): Flow {
  let raw: Json
  try {
    raw = JSON.parse(text) as Json
  } catch (e) {
    throw new Error(`It is not valid JSON: ${(e as Error).message}`)
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('It must be an object')
  const flow: Flow = { ...raw, branches: [], edges: [], steps: [] }
  for (const [i, b] of list(raw, 'branches').entries()) {
    const name = String(b['name'] ?? '')
    const problem = flow.branches.some((x) => x.name === name) ? 'it is listed twice' : nameProblem(flow, name)
    if (problem) throw new Error(`Branch "${name}" ${problem.replace(/^it /, '')}`)
    flow.branches.push({ ...b, name, protected: flag(b, 'protected'), x: number(b['x'], 0), y: number(b['y'], 90 * i) })
  }
  const known = (name: unknown) => {
    if (!flow.branches.some((b) => b.name === name)) throw new Error(`"${String(name)}" is not one of the branches`)
    return name as string
  }
  flow.edges = list(raw, 'edges').map((e) => ({ ...e, from: known(e['from']), to: known(e['to']) }))
  flow.steps = list(raw, 'steps').map((s) => {
    const { on, run } = s
    if (on !== 'commit' && on !== 'push' && on !== 'merge') throw new Error(`A step cannot run on "${String(on)}"`)
    if (typeof run !== 'string') throw new Error('A step needs a "run" command')
    if (on !== 'merge' && s['into'] !== undefined) throw new Error('Only a merge step can have "into"')
    if (run.search(HIDDEN) >= 0) throw new Error('A command has hidden characters or line breaks')
    if (run.length > MAX_COMMAND) throw new Error(`A command is longer than ${MAX_COMMAND} characters`)
    return { ...s, on, run, required: flag(s, 'required'), ...(on === 'merge' && { into: known(s['into']) }) }
  })
  for (const s of flow.steps) {
    if (flow.steps.filter((x) => x.on === s.on && x.into === s.into).length > MAX_STEPS) {
      throw new Error(`There are more than ${MAX_STEPS} steps for one event`)
    }
  }
  return flow
}

export const formatFlow = (flow: Flow): string => JSON.stringify(flow, null, 2) + '\n'

export function matches(pattern: string, branch: string): boolean {
  const literal = pattern.split('*').map((part) => part.replace(/[\\^$.|?+()[\]{}]/g, '\\$&'))
  return new RegExp(`^${literal.join('.+')}$`).test(branch)
}

/** The entry for a branch: its own name first, then the longest pattern. */
export const branchOf = (flow: Flow, branch: string): FlowBranch | undefined =>
  flow.branches.find((b) => b.name === branch) ??
  flow.branches.filter((b) => matches(b.name, branch)).sort((a, b) => b.name.length - a.name.length)[0]

export const targetsOf = (flow: Flow, name: string): string[] => flow.edges.filter((e) => e.from === name).map((e) => e.to)

/** The branches that work reaches from `name`, the nearest first. */
export function leadsTo(flow: Flow, name: string): string[] {
  const found = new Set([name])
  for (const at of found) targetsOf(flow, at).forEach((to) => found.add(to))
  return [...found].filter((n) => n !== name && !n.includes('*'))
}

/** What a new branch of `pattern` can start from. Where a pattern has no branches yet, it is where those would start. */
export function startsFrom(flow: Flow, pattern: string, branches: string[]): string[] {
  const asked = new Set([pattern])
  for (let names = basesOf(flow, pattern); names.length > 0; ) {
    const found = names.flatMap((n) => (n.includes('*') ? branches.filter((b) => matches(n, b)) : [n]))
    if (found.length > 0) return [...new Set(found)]
    names = [...new Set(names.flatMap((n) => basesOf(flow, n)))].filter((n) => !asked.has(n))
    names.forEach((n) => asked.add(n))
  }
  return []
}

/** Where a branch starts: the exact branch that flows into it, else where it goes. */
export function basesOf(flow: Flow, pattern: string): string[] {
  // Never a pattern: new work does not start from someone's feature.
  const into = flow.edges.filter((e) => e.to === pattern && !e.from.includes('*')).map((e) => e.from)
  return into.length > 0 ? into : targetsOf(flow, pattern)
}

/** `target` is the branch merged into. */
export function stepsFor(flow: Flow, on: Step['on'], target = ''): Step[] {
  const into = branchOf(flow, target)?.name
  return flow.steps.filter((s) => s.on === on && s.run.trim() !== '' && (on !== 'merge' || s.into === into))
}

/** Why `name` cannot be used, or null. `except` is the branch being renamed. */
export function nameProblem(flow: Flow, name: string, except?: string): string | null {
  if (name !== except && flow.branches.some((b) => b.name === name)) return 'already exists'
  if (name === '') return 'needs a name'
  if (name.split('*').length > 2) return 'can have only one *'
  return /[\s~^:?[\\\p{Cc}]|\.\.|\/\/|@\{|^[-/.]|[/.]$|\.lock$/u.test(name) ? 'is not a valid branch name' : null
}

export function renameBranch(flow: Flow, from: string, to: string): Flow {
  const name = (n: string) => (n === from ? to : n)
  return {
    ...flow,
    branches: flow.branches.map((b) => ({ ...b, name: name(b.name) })),
    edges: flow.edges.map((e) => ({ ...e, from: name(e.from), to: name(e.to) })),
    steps: flow.steps.map((s) => (s.into === undefined ? s : { ...s, into: name(s.into) }))
  }
}

/** Takes its edges and merge steps along. */
export const removeBranch = (flow: Flow, name: string): Flow => ({
  ...flow,
  branches: flow.branches.filter((b) => b.name !== name),
  edges: flow.edges.filter((e) => e.from !== name && e.to !== name),
  steps: flow.steps.filter((s) => s.into !== name)
})

export function setEdge(flow: Flow, { from, to }: FlowEdge, on: boolean): Flow {
  const others = flow.edges.filter((e) => e.from !== from || e.to !== to)
  const has = others.length < flow.edges.length
  if (from === to || on === has) return flow
  return { ...flow, edges: on ? [...flow.edges, { from, to }] : others }
}

export const starterFlow = (main: string): Flow => ({
  branches: [
    { name: 'feature/*', protected: false, x: 0, y: 0 },
    { name: 'bugfix/*', protected: false, x: 0, y: 120 },
    { name: main, protected: true, x: 320, y: 60 }
  ],
  edges: [
    { from: 'feature/*', to: main },
    { from: 'bugfix/*', to: main }
  ],
  steps: []
})
