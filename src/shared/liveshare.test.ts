import { expect, test, vi } from 'vitest'
import { type Channel, Joiner, PART, split, Wire, type Msg } from './liveshare'

const roundTrip = (text: string) => {
  const joiner = new Joiner()
  const out = split(text).map((p) => joiner.push(p))
  return { out, parts: split(text).length }
}

test('a part longer than a part can be is refused', () => {
  expect(() => new Joiner().push('x|0|1|' + 'y'.repeat(PART * 2))).toThrow('broken part')
})

test.each([['', 1], ['x'.repeat(PART), 1], ['x'.repeat(PART + 1), 2], ['x'.repeat(PART * 3), 3]])('a text of %#: parts and the text back', (text, parts) => {
  const r = roundTrip(text)
  expect(r.parts).toBe(parts)
  expect(r.out.filter((x) => x !== null)).toEqual([text])
  expect(r.out.at(-1)).toBe(text)
})

test('a character of two code units is never cut in two', () => {
  const text = 'x'.repeat(PART - 1) + '😀' + 'y'.repeat(10)
  for (const part of split(text)) expect(part.split('|').slice(3).join('|')).not.toMatch(/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/)
  expect(roundTrip(text).out.at(-1)).toBe(text)
})

test('parts of two messages may be mixed', () => {
  const a = split('a'.repeat(PART * 2))
  const b = split('b'.repeat(PART * 2))
  const joiner = new Joiner()
  expect([joiner.push(a[0]!), joiner.push(b[0]!), joiner.push(a[1]!), joiner.push(b[1]!)].map((x) => x?.[0] ?? null)).toEqual([null, null, 'a', 'b'])
})

test.each(['nothing', '1|0|1', 'X|0|1|y', '1|1|1|y', '1|0|0|y', '1|0|99999|y'])('a broken part %s is refused', (part) => {
  expect(() => new Joiner().push(part)).toThrow()
})

test('too many unfinished messages are refused', () => {
  const joiner = new Joiner()
  expect(() => {
    for (let i = 0; i < 20; i++) joiner.push(split('z'.repeat(PART * 2))[0]!)
  }).toThrow()
})

function channel(buffered = () => 0) {
  const sent: string[] = []
  const ch: Channel = { send: (t) => void sent.push(t), onMessage: () => {}, onClose: () => {}, close: () => {}, buffered }
  return { ch, sent }
}

test('a wire sends whole messages in parts and takes them in', () => {
  const { ch, sent } = channel()
  new Wire(ch, () => {}, () => {}).send({ t: 'close', path: 'p'.repeat(PART * 2) })
  expect(sent).toHaveLength(3)
  const got: Msg[] = []
  let listener = (_: string) => {}
  const other: Channel = { ...ch, onMessage: (cb) => void (listener = cb) }
  new Wire(other, (m) => got.push(m), () => {})
  sent.forEach((s) => listener(s))
  expect(got).toEqual([{ t: 'close', path: 'p'.repeat(PART * 2) }])
})

test('a wire waits while the channel is full', async () => {
  vi.useFakeTimers()
  let full = 2 * 1024 * 1024
  const { ch, sent } = channel(() => full)
  new Wire(ch, () => {}, () => {}).send({ t: 'close', path: 'a' })
  expect(sent).toEqual([])
  full = 0
  await vi.advanceTimersByTimeAsync(100)
  expect(sent).toHaveLength(1)
  vi.useRealTimers()
})

test('rubbish from the other side is reported', () => {
  let listener = (_: string) => {}
  const { ch } = channel()
  const bad = vi.fn()
  new Wire({ ...ch, onMessage: (cb) => void (listener = cb) }, () => {}, bad)
  listener('garbage')
  expect(bad).toHaveBeenCalledTimes(1)
  listener(split('{"nope":1}')[0]!)
  expect(bad).toHaveBeenCalledTimes(2)
})
