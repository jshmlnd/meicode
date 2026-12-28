import { expect, test } from 'vitest'
import { type Box, crossings, routes } from './node-graph-routes'

const box = (x: number, y: number, height = 38): Box => ({ x, y, width: 166, height })
const boxes = new Map([
  ['feature/*', box(-42, -111)], ['bugfix/*', box(-39, 155)], ['dev', box(180, 7)],
  ['staging', box(482, 10)], ['master', box(737, 5, 51)], ['hotfix/*', box(587, 163)]
])
const flow = [
  ['feature/*', 'dev'], ['staging', 'master'], ['dev', 'staging'], ['bugfix/*', 'dev'], ['hotfix/*', 'master'], ['hotfix/*', 'dev'], ['master', 'hotfix/*']
].map(([from, to]) => ({ from: from!, to: to! }))
const go = (from: string, to: string, edges = flow) => routes(boxes, edges)[edges.findIndex((e) => e.from === from && e.to === to)]!
const inside = (at: { x: number; y: number }, b: Box) => at.x > b.x && at.x < b.x + b.width && at.y > b.y && at.y < b.y + b.height

test('a whole workflow: no line crosses another or runs through a branch', () => {
  const all = routes(boxes, flow).map((r) => r!.line)
  all.forEach((line, i) => all.slice(i + 1).forEach((other) => expect(crossings(line, other)).toBe(0)))
  for (const line of all) for (const b of boxes.values()) expect(line.slice(1).some((p) => inside(p, b))).toBe(false)
})

test('forward goes from the right to the left side, back from the side to below, both ways beside each other', () => {
  expect(go('dev', 'staging')).toMatchObject({ start: { x: 346, y: 26 }, tip: { x: 482, y: 29 }, turn: 0 })
  expect(go('hotfix/*', 'dev')).toMatchObject({ start: { x: 587, y: 182 }, tip: { x: 263, y: 45 }, turn: 270 })
  const [up, down] = [go('hotfix/*', 'master'), go('master', 'hotfix/*')]
  expect([up.turn, down.turn]).toEqual([270, 90])
  expect(up.start.x - down.tip.x).toBe(18)
  expect(up.tip.x - down.start.x).toBe(18)
})

test('a line past a branch goes around it, and one to a missing branch is none', () => {
  const past = go('dev', 'master', [{ from: 'dev', to: 'master' }])
  expect(past.line.some((p) => inside(p, boxes.get('staging')!))).toBe(false)
  expect(routes(boxes, [{ from: 'dev', to: 'gone' }])).toEqual([undefined])
})
