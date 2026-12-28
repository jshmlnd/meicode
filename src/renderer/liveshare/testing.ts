// Stand-ins for the tests of LiveShare: no network, no Monaco, no disk.
import { vi } from 'vitest'
import type { DirEntry, FileContent, FsEvent } from '../../shared/api'
import type { Channel } from '../../shared/liveshare'
import { Room, type Socket } from '../../shared/room'
import type { Pos, Range, TextModel } from './doc'
import type { Models, Peer, Signaling } from './host'

/** The part of a Monaco model that doc.ts uses, over a string (offsets are UTF-16, as in Monaco). */
export class FakeModel implements TextModel {
  value: string
  edits: { range: Range; text: string }[][] = []
  private listeners = new Set<(e: { changes: { rangeOffset: number; rangeLength: number; text: string }[] }) => void>()
  constructor(value = '') {
    this.value = value
  }
  getValue = () => this.value
  getOffsetAt({ lineNumber, column }: Pos): number {
    const lines = this.value.split('\n')
    return lines.slice(0, lineNumber - 1).reduce((n, l) => n + l.length + 1, 0) + column - 1
  }
  getPositionAt(offset: number): Pos {
    const before = this.value.slice(0, offset).split('\n')
    return { lineNumber: before.length, column: before[before.length - 1]!.length + 1 }
  }
  applyEdits(edits: { range: Range; text: string }[]): void {
    this.edits.push(edits)
    const list = edits
      .map((e) => ({ from: this.getOffsetAt({ lineNumber: e.range.startLineNumber, column: e.range.startColumn }), to: this.getOffsetAt({ lineNumber: e.range.endLineNumber, column: e.range.endColumn }), text: e.text }))
      .sort((a, b) => b.from - a.from)
    const changes = list.map((c) => ({ rangeOffset: c.from, rangeLength: c.to - c.from, text: c.text }))
    for (const c of list) this.value = this.value.slice(0, c.from) + c.text + this.value.slice(c.to)
    this.listeners.forEach((l) => l({ changes }))
  }
  onDidChangeContent(cb: (e: { changes: { rangeOffset: number; rangeLength: number; text: string }[] }) => void) {
    this.listeners.add(cb)
    return { dispose: () => void this.listeners.delete(cb) }
  }
  /** The user types: replaces [from, to). */
  type(from: number, to: number, text: string): void {
    const a = this.getPositionAt(from)
    const b = this.getPositionAt(to)
    this.applyEdits([{ range: { startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column }, text }])
  }
}

/** Two ends of one data channel; what is sent waits until the other end listens. */
export function pair(): [Channel, Channel] {
  interface End { inbox: string[]; handler: ((t: string) => void) | null; closers: (() => void)[]; closed: boolean; other: End | null }
  const make = (): End => ({ inbox: [], handler: null, closers: [], closed: false, other: null })
  const [a, b] = [make(), make()]
  a.other = b
  b.other = a
  const deliver = (to: End) => queueMicrotask(() => to.handler && to.inbox.splice(0).forEach((t) => to.handler!(t)))
  const end = (me: End): Channel => ({
    send: (text) => {
      if (me.closed || me.other!.closed) return
      me.other!.inbox.push(text)
      deliver(me.other!)
    },
    onMessage: (cb) => {
      me.handler = cb
      deliver(me)
    },
    onClose: (cb) => void me.closers.push(cb),
    close: () => {
      for (const s of [me, me.other!]) {
        if (s.closed) continue
        s.closed = true
        queueMicrotask(() => s.closers.forEach((c) => c()))
      }
    },
    buffered: () => 0
  })
  return [end(a), end(b)]
}

export const peerOf = (channel: Channel): Peer & { closed: () => boolean } => {
  let closed = false
  return { signal: () => {}, channel: Promise.resolve(channel), close: () => ((closed = true), channel.close()), closed: () => closed }
}

/** A signaling room with the real `Room` in it, one connection each for the host and for guests. */
export function hub() {
  const room = new Room()
  const connect = (attach: (s: Socket) => 'host' | string | null): (Signaling & { drop(): void; emit(m: unknown): void; seen: unknown[] }) | null => {
    const listeners = new Set<(m: unknown) => void>()
    const seen: unknown[] = []
    const deliver = (m: unknown) => queueMicrotask(() => (seen.push(m), listeners.forEach((l) => l(m))))
    const id = attach({ send: (t) => deliver(JSON.parse(t)), close: () => {} })
    if (id === null) return null
    deliver({ type: 'ice', servers: [] })
    return {
      seen,
      emit: deliver,
      send: (m) => room.receive(id, JSON.stringify(m)),
      onMessage: (cb) => (listeners.add(cb), () => void listeners.delete(cb)),
      drop: () => room.detach(id)
    }
  }
  return {
    room,
    host: () => connect((s) => (room.attachHost(s) ? 'host' : null))!,
    guest: () => connect((s) => room.attachGuest(s))!
  }
}

/** Files of a folder: `a/b.ts` is a file in the folder `a`. */
export function fakeFs(files: Record<string, string>) {
  const listeners = new Set<(e: FsEvent[]) => void>()
  const entries = (dir: string): DirEntry[] => {
    const prefix = dir ? dir + '/' : ''
    const names = new Map<string, boolean>()
    for (const path of Object.keys(files))
      if (path.startsWith(prefix)) {
        const rest = path.slice(prefix.length)
        const [first] = rest.split('/')
        names.set(first!, rest.includes('/'))
      }
    return [...names].map(([name, isDir]) => ({ name, path: prefix + name, isDir }))
  }
  return {
    files,
    read: vi.fn(async (path: string): Promise<FileContent> => {
      if (!(path in files)) throw new Error(`ENOENT ${path}`)
      return { kind: 'text', text: files[path]!, eol: '\n', bom: false, stamp: 's' }
    }),
    readDir: vi.fn(async (dir: string) => {
      const list = entries(dir)
      if (!list.length && dir) throw new Error(`ENOENT ${dir}`)
      return list
    }),
    onEvent: (cb: (e: FsEvent[]) => void) => (listeners.add(cb), () => void listeners.delete(cb)),
    emit: (e: FsEvent[]) => listeners.forEach((l) => l(e))
  }
}

/** The host's editor models, over the same files. */
export function fakeModels(files: Record<string, string>) {
  const models = new Map<string, FakeModel>()
  const result = { save: 'saved' as 'saved' | 'conflict' | Error }
  const api = {
    models,
    result,
    saves: [] as string[],
    dropped: [] as string[],
    get: vi.fn(async (path: string) => {
      if (!(path in files)) throw new Error(`ENOENT ${path}`)
      if (!models.has(path)) models.set(path, new FakeModel(files[path]))
      return models.get(path)!
    }),
    save: vi.fn(async (path: string) => {
      api.saves.push(path)
      if (result.save instanceof Error) throw result.save
      return result.save
    }),
    drop: vi.fn((path: string) => void api.dropped.push(path))
  }
  return api satisfies Models & object
}
