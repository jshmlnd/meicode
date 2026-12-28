import { expect, test } from 'vitest'
import { newCode, Room, type Socket } from './room'

class Fake implements Socket {
  sent: any[] = []
  closed = false
  send(text: string) {
    this.sent.push(JSON.parse(text))
  }
  close() {
    this.closed = true
  }
  types = () => this.sent.map((m) => m.type)
}

const say = (room: Room, from: 'host' | string, message: object) => room.receive(from, JSON.stringify(message))
function withHost() {
  const room = new Room()
  const host = new Fake()
  expect(room.attachHost(host)).toBe(true)
  return { room, host }
}
function joined(room: Room, name = 'ann') {
  const s = new Fake()
  const id = room.attachGuest(s)!
  say(room, id, { type: 'hello', name })
  return { s, id }
}

test('codes use only the alphabet', () => {
  let n = 0
  const code = newCode((max) => n++ % max)
  expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/)
  expect(newCode(() => 31)).toBe('9'.repeat(8))
})

test('a second host is refused', () => {
  const { room } = withHost()
  expect(room.attachHost(new Fake())).toBe(false)
})

test('a guest without a host is refused', () => {
  expect(new Room().attachGuest(new Fake())).toBeNull()
})

test('a joiner reaches the host with a clean name', () => {
  const { room, host } = withHost()
  const { id } = joined(room, '  bo\u0007b' + 'x'.repeat(60))
  expect(host.sent[0]).toEqual({ type: 'joiner', id, name: 'bob' + 'x'.repeat(37) })
  expect(joined(room, '\u0001 ').id && host.sent[1].name).toBe('guest')
})

test('signals from a guest count only after it is allowed', () => {
  const { room, host } = withHost()
  const { s, id } = joined(room)
  say(room, id, { type: 'signal', data: 'early' })
  expect(host.types()).toEqual(['joiner'])
  say(room, 'host', { type: 'allow', id })
  expect(s.types()).toEqual(['allowed'])
  say(room, id, { type: 'signal', data: 'offer' })
  expect(host.sent[1]).toEqual({ type: 'signal', from: id, data: 'offer' })
  say(room, 'host', { type: 'signal', to: id, data: 'answer' })
  expect(s.sent[1]).toEqual({ type: 'signal', data: 'answer' })
})

test('the host cannot signal a waiting guest or one that is not there', () => {
  const { room } = withHost()
  const { s, id } = joined(room)
  say(room, 'host', { type: 'signal', to: id, data: 'x' })
  say(room, 'host', { type: 'signal', to: '99', data: 'x' })
  expect(s.sent).toEqual([])
})

test('deny closes that guest', () => {
  const { room } = withHost()
  const { s, id } = joined(room)
  say(room, 'host', { type: 'deny', id })
  expect(s.types()).toEqual(['denied'])
  expect(s.closed).toBe(true)
})

test('too many guests, and too many waiting', () => {
  const { room } = withHost()
  const waiting = Array.from({ length: 4 }, () => joined(room))
  expect(room.attachGuest(new Fake())).toBeNull()
  waiting.forEach(({ id }) => say(room, 'host', { type: 'allow', id }))
  for (let i = 0; i < 4; i++) expect(room.attachGuest(new Fake())).not.toBeNull()
  expect(room.attachGuest(new Fake())).toBeNull()
})

test('guests cannot reach each other', () => {
  const { room, host } = withHost()
  const a = joined(room)
  const b = joined(room)
  say(room, 'host', { type: 'allow', id: a.id })
  say(room, a.id, { type: 'signal', to: b.id, data: 'x' })
  expect(b.s.sent).toEqual([])
  expect(host.types()).toEqual(['joiner', 'joiner', 'signal'])
})

test('rubbish closes only that socket', () => {
  const { room, host } = withHost()
  const cases: [Fake, string][] = []
  for (const text of ['x'.repeat(65537), 'not json', JSON.stringify({ type: 'nope' }), JSON.stringify({ type: 'allow', id: '1' }), JSON.stringify([1])]) {
    const s = new Fake()
    const id = room.attachGuest(s)!
    room.receive(id, text)
    cases.push([s, id])
  }
  for (const [s] of cases) expect(s.closed).toBe(true)
  expect(host.closed).toBe(false)
  expect(room.attachGuest(new Fake())).not.toBeNull()
})

test('a guest that says hello twice is dropped', () => {
  const { room } = withHost()
  const { s, id } = joined(room)
  say(room, id, { type: 'hello', name: 'again' })
  expect(s.closed).toBe(true)
})

test('a guest leaving tells the host; one that never said hello does not', () => {
  const { room, host } = withHost()
  const { id } = joined(room)
  room.detach(id)
  expect(host.types()).toEqual(['joiner', 'left'])
  const quiet = room.attachGuest(new Fake())!
  room.detach(quiet)
  expect(host.types()).toEqual(['joiner', 'left'])
})

test('the host leaving ends everyone and the code', () => {
  const { room } = withHost()
  const a = joined(room)
  const b = joined(room)
  room.detach('host')
  for (const { s } of [a, b]) {
    expect(s.types()).toEqual(['ended'])
    expect(s.closed).toBe(true)
  }
  expect(room.attachGuest(new Fake())).toBeNull()
  expect(room.attachHost(new Fake())).toBe(false)
})
