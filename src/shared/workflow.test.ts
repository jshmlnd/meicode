import { expect, test } from 'vitest'
import {
  basesOf, branchOf, type Flow, formatFlow, leadsTo, matches, nameProblem, parseFlow, removeBranch, renameBranch, setEdge, starterFlow, startsFrom, stepsFor, targetsOf
} from './workflow'

const flow: Flow = {
  branches: [
    { name: 'main', protected: true, x: 400, y: 0 },
    { name: 'dev', protected: false, x: 200, y: 0 },
    { name: 'feature/*', protected: false, x: 0, y: 0 },
    { name: 'release/*', protected: false, x: 300, y: 100 }
  ],
  edges: [{ from: 'feature/*', to: 'dev' }, { from: 'dev', to: 'release/*' }, { from: 'release/*', to: 'main' }],
  steps: [
    { on: 'commit', run: 'npm run lint', required: true },
    { on: 'commit', run: '  ', required: true },
    { on: 'merge', into: 'release/*', run: 'npm test', required: true }
  ]
}

test('a flow survives being written and read, with keys it does not know', () => {
  expect(parseFlow(formatFlow(flow))).toEqual(flow)
  const extra = { ...flow, note: 'mine', branches: [{ ...flow.branches[0]!, color: 'red' }], edges: [], steps: [] }
  expect(JSON.parse(formatFlow(renameBranch(parseFlow(JSON.stringify(extra)), 'main', 'trunk')))).toMatchObject({
    note: 'mine', branches: [{ name: 'trunk', color: 'red' }]
  })
})

test('a hand-written flow may leave out positions, flags and empty lists', () => {
  const read = parseFlow('{ "branches": [{ "name": "main" }, { "name": "dev" }] }')
  expect(read).toMatchObject({ branches: [{ protected: false }, { protected: false }], edges: [], steps: [] })
  expect(read.branches[0]).not.toMatchObject({ x: read.branches[1]!.x, y: read.branches[1]!.y })
})

test.each([
  ['{', /not valid JSON/],
  ['[]', /must be an object/],
  ['{"branches":[{"name":"a"},{"name":"a"}]}', /"a" is listed twice/],
  ['{"branches":[{"name":"a b"}]}', /"a b"/],
  ['{"branches":[],"edges":[{"from":"x","to":"y"}]}', /"x"/],
  ['{"branches":[],"steps":[{"on":"deploy","run":"x"}]}', /"deploy"/],
  ['{"branches":[],"steps":[{"on":"merge","into":"x","run":"y"}]}', /"x"/],
  ['{"branches":[],"steps":[{"on":"commit","run":5}]}', /run/],
  // It would split the steps that are counted from the steps that run.
  ['{"branches":[{"name":"a"}],"steps":[{"on":"commit","into":"a","run":"x"}]}', /into/]
])('a broken flow says what is wrong: %s', (text, message) => {
  expect(() => parseFlow(text)).toThrow(message)
})

test('a command cannot hide part of itself in the approval prompt', () => {
  const withRun = (run: string, count = 1) =>
    JSON.stringify({ branches: [], steps: Array.from({ length: count }, () => ({ on: 'commit', run })) })
  // newline, NUL, right-to-left override, zero-width space, line separator
  for (const code of [10, 0, 0x202e, 0x200b, 0x2028]) {
    expect(() => parseFlow(withRun(`a${String.fromCharCode(code)}b`))).toThrow(/hidden/)
  }
  expect(() => parseFlow(withRun('x'.repeat(501)))).toThrow(/500/)
  expect(() => parseFlow(withRun('x', 11))).toThrow(/10/)
  expect(() => parseFlow(withRun('x', 10))).not.toThrow()
})

test('patterns', () => {
  expect(matches('feature/*', 'feature/a/b')).toBe(true)
  expect(matches('feature/*', 'feature/')).toBe(false)
  expect(matches('v1.x', 'v1zx')).toBe(false)
  expect(branchOf(flow, 'feature/x')?.name).toBe('feature/*')
  const two = { ...flow, branches: [...flow.branches, { name: '*', protected: false, x: 0, y: 0 }] }
  expect([branchOf(two, 'feature/x')?.name, branchOf(two, 'dev')?.name, branchOf(two, 'other')?.name]).toEqual(['feature/*', 'dev', '*'])
  expect(branchOf(flow, 'other')).toBeUndefined()
})

test('where a branch starts and where it goes', () => {
  expect([basesOf(flow, 'feature/*'), targetsOf(flow, 'feature/*')]).toEqual([['dev'], ['dev']])
  expect([basesOf(flow, 'release/*'), targetsOf(flow, 'release/*')]).toEqual([['dev'], ['main']])
})

test('a pattern is never a base: work does not start from someone else\'s feature', () => {
  const f = { ...flow, edges: [{ from: 'feature/*', to: 'release/*' }, { from: 'release/*', to: 'main' }] }
  expect(basesOf(f, 'release/*')).toEqual(['main'])
})

test('a pattern without branches yet leads on to where those would start', () => {
  const f = parseFlow(JSON.stringify({
    branches: ['feature/*', 'dev/*', 'master', 'loop/*'].map((name) => ({ name })),
    edges: [['feature/*', 'dev/*'], ['dev/*', 'master'], ['loop/*', 'loop/*']].map(([from, to]) => ({ from, to }))
  }))
  expect(startsFrom(f, 'feature/*', ['master'])).toEqual(['master'])
  expect(startsFrom(f, 'feature/*', ['master', 'dev/1', 'dev/2'])).toEqual(['dev/1', 'dev/2'])
  expect(startsFrom(f, 'loop/*', ['master'])).toEqual([])
  expect(leadsTo(f, 'feature/*')).toEqual(['master'])
  expect(leadsTo(f, 'master')).toEqual([])
})

test('steps for an event', () => {
  expect(stepsFor(flow, 'commit').map((s) => s.run)).toEqual(['npm run lint'])
  expect(stepsFor(flow, 'merge', 'release/1.0').map((s) => s.run)).toEqual(['npm test'])
  expect(stepsFor(flow, 'merge', 'main')).toEqual([])
})

test('renaming and removing take edges and merge steps along', () => {
  const renamed = renameBranch(flow, 'release/*', 'rel/*')
  expect(renamed.edges.slice(1)).toEqual([{ from: 'dev', to: 'rel/*' }, { from: 'rel/*', to: 'main' }])
  expect(renamed.steps[2]).toMatchObject({ into: 'rel/*' })
  const removed = removeBranch(flow, 'release/*')
  expect([removed.edges, removed.steps.length]).toEqual([[{ from: 'feature/*', to: 'dev' }], 2])
})

test('names', () => {
  expect(nameProblem(flow, 'dev')).toMatch(/already/)
  expect(nameProblem(flow, 'dev', 'dev')).toBe(null)
  for (const bad of ['', 'a b', '-x', 'a..b', 'a*b*', 'a:b', 'a/', '/a', 'a~1']) expect(nameProblem(flow, bad)).not.toBe(null)
  for (const good of ['x', 'hotfix/*', '*', 'user/*/wip', 'v1.2']) expect(nameProblem(flow, good)).toBe(null)
})

test('edges are added once and removed; none to itself', () => {
  const edge = { from: 'dev', to: 'main' }
  expect(setEdge(setEdge(flow, edge, true), edge, true).edges).toHaveLength(4)
  expect(setEdge(flow, flow.edges[0]!, false).edges).toHaveLength(2)
  expect(setEdge(flow, { from: 'dev', to: 'dev' }, true)).toEqual(flow)
})

test('the starter flow is valid', () => {
  const s = starterFlow('master')
  expect(parseFlow(formatFlow(s))).toEqual(s)
  expect([branchOf(s, 'master')?.protected, targetsOf(s, 'feature/*'), targetsOf(s, 'bugfix/*')]).toEqual([true, ['master'], ['master']])
})
