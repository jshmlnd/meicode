// Made for meicode's copy of MeiUI's node graph: on which sides a line leaves and arrives, so that it stays clear of the rest.

export type Point = { x: number; y: number }
export type Box = Point & { width: number; height: number }
/** `line` ends a little before `tip`, where the arrow is. `turn` is the arrow's, in degrees. */
export type Route = { path: string; line: Point[]; start: Point; tip: Point; turn: number }

type Side = 'left' | 'right' | 'top' | 'bottom'
type Way = { out: Side; into: Side; cost: number }

const OUTWARD = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } }
const TURN = { left: 0, top: 90, right: 180, bottom: 270 } // of an arrow that arrives there
const ROOM = 24 // what a line needs between two nodes
const ARROW = 7
const BESIDE = 9 // how far lines of both directions stay from the middle of a side
const flat = (side: Side) => side === 'left' || side === 'right'
const middle = (box: Box): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })

/** The ways that are open from one node to another. Work goes to the right, so that way costs nothing. */
function ways(a: Box, b: Box): Way[] {
  const [from, to] = [middle(a), middle(b)]
  const gap = { right: b.x - a.x - a.width, left: a.x - b.x - b.width, bottom: b.y - a.y - a.height, top: a.y - b.y - b.height }
  const across: Side = to.x < from.x ? 'left' : 'right'
  const along: Side = to.y < from.y ? 'top' : 'bottom'
  const beside = Math.abs(to.x - from.x)
  const apart = Math.abs(to.y - from.y)
  const open: Way[] = []
  if (gap.right >= ROOM) open.push({ out: 'right', into: 'left', cost: 0 })
  if (gap[along] >= ROOM) open.push({ out: along, into: along === 'top' ? 'bottom' : 'top', cost: 40 + Math.max(0, gap.left, gap.right) / 3 })
  if (beside >= a.width / 2 + ROOM && apart >= b.height / 2 + ROOM) open.push({ out: across, into: along === 'top' ? 'bottom' : 'top', cost: 50 })
  if (beside >= b.width / 2 + ROOM && apart >= a.height / 2 + ROOM) open.push({ out: along, into: across === 'left' ? 'right' : 'left', cost: 50 })
  if (gap.left >= ROOM) open.push({ out: 'left', into: 'right', cost: 100 })
  return [...open, { out: 'top', into: 'top', cost: 120 }, { out: 'bottom', into: 'bottom', cost: 120 }]
}

/** Lines of both directions on one side keep to their right, as on a road. */
const lane = (side: Side, leaves: boolean) => {
  const { x, y } = OUTWARD[side]
  const on = leaves ? BESIDE : -BESIDE
  return { x: -y * on, y: x * on }
}

function draw(a: Box, b: Box, { out, into }: Way, shared: (end: 'out' | 'into') => boolean): Route {
  const spot = (box: Box, side: Side, leaves: boolean): Point => {
    const at = middle(box)
    // Above each other: straight down where they overlap, else from the nearest corners.
    if (!flat(out) && !flat(into) && out !== into) {
      const inner = (one: Box) => [one.x + one.width / 6, one.x + (one.width * 5) / 6] as const
      const between = (Math.max(inner(a)[0], inner(b)[0]) + Math.min(inner(a)[1], inner(b)[1])) / 2
      at.x = Math.min(inner(box)[1], Math.max(inner(box)[0], between))
    }
    const move = shared(leaves ? 'out' : 'into') ? lane(side, leaves) : { x: 0, y: 0 }
    const n = OUTWARD[side]
    return { x: at.x + (n.x * box.width) / 2 + move.x, y: at.y + (n.y * box.height) / 2 + move.y }
  }
  const start = spot(a, out, true)
  const tip = spot(b, into, false)
  const [n, m] = [OUTWARD[out], OUTWARD[into]]
  const end = { x: tip.x + m.x * ARROW, y: tip.y + m.y * ARROW }
  const far = { x: Math.abs(end.x - start.x), y: Math.abs(end.y - start.y) }
  const bend = out === into ? 48 + far.x / 8 : 0
  const pull = (side: Side) => bend || Math.max(ROOM, (flat(side) ? far.x : far.y) * (flat(out) === flat(into) ? 0.5 : 0.65))
  const c = { x: start.x + n.x * pull(out), y: start.y + n.y * pull(out) }
  const d = { x: end.x + m.x * pull(into), y: end.y + m.y * pull(into) }
  const line = Array.from({ length: 17 }, (_, i) => {
    const t = i / 16
    const [w0, w1, w2, w3] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3]
    return { x: w0 * start.x + w1 * c.x + w2 * d.x + w3 * end.x, y: w0 * start.y + w1 * c.y + w2 * d.y + w3 * end.y }
  })
  return { path: `M${start.x} ${start.y}C${c.x} ${c.y} ${d.x} ${d.y} ${end.x} ${end.y}`, line, start, tip, turn: TURN[into] }
}

const near = (p: Point, box: Box) => p.x > box.x - 8 && p.x < box.x + box.width + 8 && p.y > box.y - 8 && p.y < box.y + box.height + 8
const side = (a: Point, b: Point, p: Point) => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))
/** How often two lines cross. That they start or end together does not count. */
export const crossings = (one: Point[], two: Point[]): number =>
  one.slice(1).reduce((sum, b, i) => {
    const a = one[i]!
    return sum + two.slice(1).filter((d, j) => side(a, b, two[j]!) * side(a, b, d) < 0 && side(two[j]!, d, a) * side(two[j]!, d, b) < 0).length
  }, 0)

/** A route for every edge, in their order; none where a node is missing. */
// shortcut: every way is held against every line before it, fine for some hundred lines; keep a grid of them for more.
export function routes(boxes: Map<string, Box>, edges: { from: string; to: string }[]): (Route | undefined)[] {
  const placed: { at: number; a: Box; b: Box; way: Way; route: Route }[] = []
  const taken = new Set<string>()
  const todo = edges.flatMap(({ from, to }, at) => {
    const [a, b] = [boxes.get(from), boxes.get(to)]
    return a && b ? [{ at, from, to, a, b, open: ways(a, b) }] : []
  })
  // What goes to the right comes first, the others make way.
  for (const { at, from, to, a, b, open } of todo.toSorted((p, q) => p.open[0]!.cost - q.open[0]!.cost)) {
    const others = [...boxes].filter(([id]) => id !== from && id !== to).map(([, box]) => box)
    const cost = (way: Way, { line }: Route) =>
      way.cost +
      0.15 * line.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - line[i]!.x, p.y - line[i]!.y), 0) +
      1000 * others.filter((box) => line.some((p) => near(p, box))).length +
      60 * placed.reduce((sum, other) => sum + crossings(line, other.route.line), 0) +
      (flat(way.out) && taken.has(`into ${way.out} ${from}`) ? 30 : 0) +
      (flat(way.into) && taken.has(`out ${way.into} ${to}`) ? 30 : 0)
    const best = open.map((way) => ({ way, route: draw(a, b, way, () => true) })).map((o) => ({ ...o, cost: cost(o.way, o.route) })).toSorted((p, q) => p.cost - q.cost)[0]!
    placed.push({ at, a, b, ...best })
    taken.add(`out ${best.way.out} ${from}`).add(`into ${best.way.into} ${to}`)
  }
  const result: (Route | undefined)[] = edges.map(() => undefined)
  for (const { at, a, b, way } of placed) {
    const { from, to } = edges[at]!
    result[at] = draw(a, b, way, (end) => (end === 'out' ? taken.has(`into ${way.out} ${from}`) : taken.has(`out ${way.into} ${to}`)))
  }
  return result
}
