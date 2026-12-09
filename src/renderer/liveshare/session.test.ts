import { describe, expect, test, vi } from 'vitest'
import { type Channel, type Msg, Wire } from '../../shared/liveshare'
import { join, type Guest } from './guest'
import { allowed, MAX_FILE, startHost, type Host } from './host'
import { fakeFs, fakeModels, FakeModel, hub, pair, peerOf } from './testing'

const FILES = { 'a.txt': 'hello\nworld', 'src/b.ts': 'let b = 1', '.git/config': 'secret', 'big.txt': 'x'.repeat(MAX_FILE + 1) }

function setup(files: Record<string, string> = { ...FILES }, host: { approve?: (name: string) => Promise<boolean>; timeouts?: { approve?: number; connect?: number }; neverConnect?: boolean; check?: (path: string) => Promise<void> } = {}) {
  const net = hub()
  const fs = fakeFs(files)
  const models = fakeModels(files)
  const guestEnds: Channel[] = []
  const peers: ReturnType<typeof peerOf>[] = []
  const approve = vi.fn(host.approve ?? (async () => true))
  const h = startHost({
    signaling: net.host(),
    fs,
    models,
    check: host.check ?? (async () => undefined),
    approve,
    name: 'Host',
    folder: 'proj',
    timeouts: host.timeouts,
    accept: () => {
      const [mine, theirs] = pair()
      guestEnds.push(theirs)
      const peer = peerOf(mine)
      if (host.neverConnect) peer.channel = new Promise(() => {})
      peers.push(peer)
      return peer
    }
  })
  const sigs: ReturnType<typeof net.guest>[] = []
  const guest = (name = 'ann', timeouts?: { connect?: number; request?: number }): Promise<Guest> => {
    const signaling = net.guest()
    sigs.push(signaling)
    return join({ signaling, name, timeouts, dial: () => peerOf(guestEnds.shift()!) })
  }
  /** A joiner that talks the protocol by hand, to say what a real guest never would. */
  async function raw() {
    const sig = net.guest()
    sig.send({ type: 'hello', name: 'evil' })
    await vi.waitFor(() => expect(sig.seen.some((m: any) => m.type === 'allowed')).toBe(true))
    const got: Msg[] = []
    const closed = vi.fn()
    const end = guestEnds.shift()!
    const wire = new Wire(end, (m) => got.push(m), () => {})
    end.onClose(closed)
    await vi.waitFor(() => expect(got.some((m) => m.t === 'hello')).toBe(true))
    return { wire, got, closed }
  }
  return { net, fs, models, host: h as Host, guest, raw, approve, peers, sigs }
}

/** A guest's editor model for a file it opened. */
async function open(g: Guest, path: string): Promise<FakeModel> {
  const content = await g.fs.read(path)
  if (content.kind !== 'text') throw new Error('not text')
  const model = new FakeModel(content.text)
  g.attach(path, model)
  return model
}
const listing = async (g: Guest, dir = '') => (await g.fs.readDir(dir)).map((e) => e.name)

describe('getting in', () => {
  test('the host is asked with the name, and the guest gets in', async () => {
    const s = setup()
    const g = await s.guest('ann')
    expect(s.approve).toHaveBeenCalledWith('ann')
    expect(g.host).toEqual({ name: 'Host', folder: 'proj' })
    expect(g.color).toBe(1)
    expect(s.host.people()).toEqual([{ id: expect.any(String), name: 'ann', color: 1 }])
    expect((await s.guest('bob')).color).toBe(2)
  })

  test('a denied joiner gets nothing', async () => {
    const s = setup(undefined, { approve: async () => false })
    await expect(s.guest()).rejects.toThrow('did not let you in')
    expect(s.host.people()).toEqual([])
    expect(s.peers).toEqual([])
  })

  test('no answer in time means no', async () => {
    const s = setup(undefined, { approve: () => new Promise(() => {}), timeouts: { approve: 30 } })
    await expect(s.guest()).rejects.toThrow('did not let you in')
  })

  test('a connection that never completes is given up on, on both sides', async () => {
    const s = setup(undefined, { neverConnect: true, timeouts: { connect: 30 } })
    await expect(s.guest('ann', { connect: 30 })).rejects.toThrow(/Could not connect|connection to the host was lost/)
    await vi.waitFor(() => expect(s.peers[0]!.closed()).toBe(true))
    expect(s.host.people()).toEqual([])
  })

  test('a joiner that leaves before the host answers is forgotten', async () => {
    let answer = (_: boolean) => {}
    const s = setup(undefined, { approve: () => new Promise((r) => (answer = r)) })
    const sig = s.net.guest()
    sig.send({ type: 'hello', name: 'ann' })
    await vi.waitFor(() => expect(s.approve).toHaveBeenCalled())
    sig.drop()
    answer(true)
    await new Promise((r) => setTimeout(r, 20))
    expect(s.peers).toEqual([])
  })
})

describe('what a guest can reach', () => {
  test('the tree, without .git', async () => {
    const g = await setup().guest()
    expect((await listing(g)).sort()).toEqual(['a.txt', 'big.txt', 'src'])
    expect(await listing(g, 'src')).toEqual(['b.ts'])
  })

  test.each(['.git', '.GIT', 'src/../..', '..', '../x', 'C:\\x', 'c:/x', '/etc', 'src\\b.ts', '.git/config', 'nope'])('the folder %s is refused', async (path) => {
    const g = await setup().guest()
    await expect(g.fs.readDir(path)).rejects.toThrow()
  })

  test.each(['.git/config', '../x', 'C:\\x', '/etc/passwd', 'src/b.ts', 'nope.txt'])('the file %s is refused when it was not offered', async (path) => {
    const g = await setup().guest()
    await expect(g.fs.read(path)).rejects.toThrow()
  })

  test('a file listed can be opened; a folder cannot be read as a file', async () => {
    const g = await setup().guest()
    await listing(g, '')
    await listing(g, 'src')
    expect(await g.fs.read('src/b.ts')).toMatchObject({ kind: 'text', text: 'let b = 1' })
    await expect(g.fs.read('src')).rejects.toThrow()
  })

  test('a file over 2 MiB is too large; one of exactly 2 MiB opens, in parts', async () => {
    const exact = 'abc\n'.repeat(MAX_FILE / 4)
    const g = await setup({ ...FILES, 'exact.txt': exact }).guest()
    await listing(g)
    expect(await g.fs.read('big.txt')).toMatchObject({ kind: 'tooLarge' })
    const content = await g.fs.read('exact.txt')
    expect(content.kind === 'text' && content.text === exact).toBe(true)
  }, 30_000)

  test('a guest cannot create, rename or delete', async () => {
    const g = await setup().guest()
    for (const f of [() => g.fs.createFile('x'), () => g.fs.createDir('x'), () => g.fs.rename('a.txt', 'b.txt'), () => g.fs.trash('a.txt')]) await expect(f()).rejects.toThrow('Not allowed')
  })

  test.each([
    ['', true], ['a/b.ts', true], ['a b/c', true],
    ['.git', false], ['x/.git/y', false], ['..', false], ['a/../b', false], ['a\\b', false], ['/a', false], ['C:/a', false], ['a\0b', false], ['x'.repeat(1025), false], [5, false]
  ])('allowed(%j) is %s', (path, ok) => expect(allowed(path)).toBe(ok))

  test.each([
    ['save', (m: any) => ({ t: 'save', id: 1, path: 'a.txt', ...m })],
    ['close', () => ({ t: 'close', path: 'a.txt' })],
    ['sync', () => ({ t: 'sync', path: 'a.txt', data: '' })],
    ['an unknown message', () => ({ t: 'hello', name: 'x', folder: 'y', you: 1 })]
  ])('%s for a file that is not open closes that guest', async (_name, make) => {
    const s = setup()
    const other = await s.guest('other')
    const evil = await s.raw()
    evil.wire.send(make({}) as Msg)
    await vi.waitFor(() => expect(evil.closed).toHaveBeenCalled())
    expect(s.host.people().map((p) => p.name)).toEqual(['other'])
    await expect(other.fs.readDir('')).resolves.toBeTruthy()
    expect(s.models.saves).toEqual([])
  })
})

describe('typing together', () => {
  test('edits go both ways, and two at once agree', async () => {
    const s = setup()
    const g = await s.guest()
    await listing(g)
    const mine = await open(g, 'a.txt')
    const hosts = (await s.models.get('a.txt')) as FakeModel
    mine.type(5, 5, '!')
    await vi.waitFor(() => expect(hosts.value).toBe('hello!\nworld'))
    hosts.type(0, 0, '> ')
    await vi.waitFor(() => expect(mine.value).toBe('> hello!\nworld'))
    mine.type(mine.value.length, mine.value.length, '\nend')
    hosts.type(0, 2, '')
    await vi.waitFor(() => expect(mine.value).toBe(hosts.value))
    expect(hosts.value).toBe('hello!\nworld\nend')
  })

  test('two guests and the host agree', async () => {
    const s = setup()
    const [a, b] = [await s.guest('a'), await s.guest('b')]
    for (const g of [a, b]) await listing(g)
    const [ma, mb] = [await open(a, 'a.txt'), await open(b, 'a.txt')]
    const hosts = (await s.models.get('a.txt')) as FakeModel
    ma.type(0, 0, 'A')
    mb.type(mb.value.length, mb.value.length, 'B')
    hosts.type(6, 6, 'H')
    await vi.waitFor(() => expect([ma.value, mb.value]).toEqual([hosts.value, hosts.value]))
    expect(hosts.value).toBe('Ahello\nH' + 'worldB')
  })

  test('a file the host reloads from disk reaches the guests', async () => {
    const s = setup()
    const g = await s.guest()
    await listing(g)
    const mine = await open(g, 'a.txt')
    const hosts = (await s.models.get('a.txt')) as FakeModel
    hosts.type(0, hosts.value.length, 'from git checkout')
    await vi.waitFor(() => expect(mine.value).toBe('from git checkout'))
  })

  test('a guest that opens a file after edits sees the current text', async () => {
    const s = setup()
    const first = await s.guest('first')
    await listing(first)
    await open(first, 'a.txt')
    ;((await s.models.get('a.txt')) as FakeModel).type(0, 0, 'NEW ')
    const late = await s.guest('late')
    await listing(late)
    expect((await late.fs.read('a.txt')) as unknown).toMatchObject({ text: 'NEW hello\nworld' })
  })

  test('closing the last use lets go of the document', async () => {
    const s = setup()
    const [a, b] = [await s.guest('a'), await s.guest('b')]
    for (const g of [a, b]) await listing(g)
    await open(a, 'a.txt')
    await open(b, 'a.txt')
    a.detach('a.txt')
    await new Promise((r) => setTimeout(r, 20))
    expect(s.models.dropped).toEqual([])
    b.detach('a.txt')
    await vi.waitFor(() => expect(s.models.dropped).toEqual(['a.txt']))
  })

  test('a guest leaving lets go of its documents', async () => {
    const s = setup()
    const g = await s.guest()
    await listing(g)
    await open(g, 'a.txt')
    g.leave()
    await vi.waitFor(() => expect(s.models.dropped).toEqual(['a.txt']))
    expect(s.host.people()).toEqual([])
  })

  test('an update over 1 MiB drops that guest', async () => {
    const s = setup()
    const g = await s.guest()
    await listing(g)
    const mine = await open(g, 'a.txt')
    mine.type(0, 0, 'x'.repeat(1_200_000))
    await vi.waitFor(() => expect(g.ended()).not.toBeNull(), { timeout: 10_000 })
    expect(s.host.people()).toEqual([])
  }, 30_000)
})

describe('saving', () => {
  async function opened() {
    const s = setup()
    const g = await s.guest()
    await listing(g)
    const mine = await open(g, 'a.txt')
    return { s, g, mine }
  }

  test('a guest saves through the host', async () => {
    const { s, g } = await opened()
    const before = await g.fs.read('a.txt')
    expect(await g.fs.write('a.txt', 'ignored', '\n', false)).toEqual({ stamp: before.kind === 'text' ? before.stamp : 'x' })
    expect(s.models.saves).toEqual(['a.txt'])
  })

  test('after a save, reading the file again still says what it said at the start, so nothing reloads', async () => {
    const { g } = await opened()
    const before = await g.fs.read('a.txt')
    const saved = await g.fs.write('a.txt', '', '\n', false)
    expect('stamp' in saved && before.kind === 'text' && saved.stamp === before.stamp).toBe(true)
  })

  test('a conflict and a failure are reported the way the host sees them', async () => {
    const { s, g } = await opened()
    s.models.result.save = 'conflict'
    expect(await g.fs.write('a.txt', '', '\n', false)).toEqual({ conflict: true })
    s.models.result.save = new Error('disk full')
    await expect(g.fs.write('a.txt', '', '\n', false)).rejects.toThrow('disk full')
  })

  test('a file that is not open cannot be saved', async () => {
    const { g } = await opened()
    await expect(g.fs.write('src/b.ts', '', '\n', false)).rejects.toThrow('not open')
  })
})

describe('links and leaving early', () => {
  test('a folder or file the host says leads out of the folder is not served', async () => {
    const s = setup({ 'a.txt': 'x', 'link/x.txt': 's', 'ln.txt': 'y' }, { check: async (p) => { if (p === 'link' || p.startsWith('link/') || p === 'ln.txt') throw new Error('outside') } })
    const g = await s.guest()
    await listing(g)
    await expect(g.fs.readDir('link')).rejects.toThrow('Not allowed')
    await expect(g.fs.read('ln.txt')).rejects.toThrow('Not allowed')
    expect((await g.fs.read('a.txt')).kind).toBe('text')
  })

  test('a guest leaving while its file loads leaves no shared text behind', async () => {
    const s = setup()
    const g = await s.guest()
    await listing(g)
    const load = s.models.get.getMockImplementation()!
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    s.models.get.mockImplementationOnce(async (p: string) => (await gate, load(p)))
    const reading = g.fs.read('a.txt').catch(() => undefined)
    await new Promise((r) => setTimeout(r, 20))
    g.leave()
    release()
    await reading
    await new Promise((r) => setTimeout(r, 20))
    expect(s.host.textOf('a.txt')).toBeNull()
  })
})

describe('the end', () => {
  test('the host stopping ends every guest', async () => {
    const s = setup()
    const [a, b] = [await s.guest('a'), await s.guest('b')]
    const why = vi.fn()
    a.onEnd(why)
    s.host.stop()
    await vi.waitFor(() => expect([a.ended(), b.ended()]).toEqual([expect.any(String), expect.any(String)]))
    expect(why).toHaveBeenCalledTimes(1)
    await expect(a.fs.readDir('')).rejects.toThrow()
    await expect(a.fs.write('a.txt', '', '\n', false)).rejects.toThrow()
    expect(s.peers.every((p) => p.closed())).toBe(true)
  })

  test('the room ending tells a guest', async () => {
    const s = setup()
    const g = await s.guest()
    s.net.room.detach('host')
    await vi.waitFor(() => expect(g.ended()).toBe('The session ended.'))
  })

  test('one guest leaving leaves the others', async () => {
    const s = setup()
    const [a, b] = [await s.guest('a'), await s.guest('b')]
    a.leave()
    await vi.waitFor(() => expect(s.host.people().map((p) => p.name)).toEqual(['b']))
    expect(await listing(b)).toContain('a.txt')
    expect(b.ended()).toBeNull()
  })

  test('the signaling connection dropping does not end a session', async () => {
    const s = setup()
    const g = await s.guest()
    s.sigs[0]!.emit({ type: 'closed' })
    await new Promise((r) => setTimeout(r, 20))
    expect(g.ended()).toBeNull()
    expect(await listing(g)).toContain('a.txt')
  })

  test('changes on the host disk make guests look again', async () => {
    const s = setup()
    const g = await s.guest()
    const seen = vi.fn()
    g.fs.onEvent(seen)
    s.fs.emit([{ type: 'add', path: 'x' }])
    await vi.waitFor(() => expect(seen).toHaveBeenCalledWith([{ type: 'change', path: '' }]))
  })
})

describe('who is who', () => {
  test('names and cursors travel, and a leaving guest is gone from the host', async () => {
    const s = setup()
    const g = await s.guest()
    g.awareness.setLocalState({ user: { name: 'ann', color: 1 } })
    await vi.waitFor(() => expect([...s.host.awareness.getStates().values()].some((v: any) => v.user?.name === 'ann')).toBe(true))
    s.host.awareness.setLocalState({ user: { name: 'Host', color: 0 } })
    await vi.waitFor(() => expect([...g.awareness.getStates().values()].some((v: any) => v.user?.name === 'Host')).toBe(true))
    g.leave()
    await vi.waitFor(() => expect([...s.host.awareness.getStates().values()].some((v: any) => v.user?.name === 'ann')).toBe(false))
  })

  test('a guest that joins later gets the names already there', async () => {
    const s = setup()
    s.host.awareness.setLocalState({ user: { name: 'Host', color: 0 } })
    const g = await s.guest()
    await vi.waitFor(() => expect([...g.awareness.getStates().values()].some((v: any) => v.user?.name === 'Host')).toBe(true))
  })
})
