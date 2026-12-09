import { Awareness, removeAwarenessStates } from 'y-protocols/awareness'
import * as Y from 'yjs'
import type { DirEntry, MeicodeApi, Unsubscribe } from '../../shared/api'
import { type Channel, type Msg, Wire } from '../../shared/liveshare'
import { bindText, type TextModel } from './doc'
import * as sync from './sync'

export interface Signaling { send(message: unknown): void; onMessage(cb: (message: unknown) => void): Unsubscribe }
/** One WebRTC connection, with the other side's signals going in and out through `signal` and the `send` it was given. */
export interface Peer { signal(data: unknown): void; channel: Promise<Channel>; close(): void }
export interface Models {
  get(path: string): Promise<TextModel | 'binary' | 'tooLarge'>
  save(path: string): Promise<'saved' | 'conflict'>
  /** Nobody shares this document any more; let go of it unless the host has it open. */
  drop(path: string): void
}
export interface Person { id: string; name: string; color: number }
export interface HostDeps {
  signaling: Signaling
  fs: Pick<MeicodeApi['fs'], 'read' | 'readDir' | 'onEvent'>
  /** Throws when the path leads out of the folder or into .git behind a link. */
  check(path: string): Promise<void>
  models: Models
  accept(ice: unknown[], send: (data: unknown) => void): Peer
  approve(name: string): Promise<boolean>
  name: string
  folder: string
  timeouts?: { approve?: number; connect?: number }
}
export interface Host {
  awareness: Awareness
  /** The shared text of a document a guest has open, for drawing cursors. */
  textOf(path: string): { text: Y.Text; doc: Y.Doc } | null
  people(): Person[]
  onPeople(cb: () => void): Unsubscribe
  stop(): void
}

export const MAX_FILE = 2 * 1024 * 1024

/** Paths a guest may ask for: inside the folder, not `.git`. (The main process checks the folder again.) */
export function allowed(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.length <= 1024 &&
    !/[\\\0]|^\/|^[a-z]:/i.test(path) &&
    !path.split('/').some((part) => part === '..' || part.toLowerCase() === '.git')
  )
}

interface Guest {
  id: string
  name: string
  color: number
  peer: Peer | null
  wire: Wire | null
  offered: Set<string>
  open: Set<string>
  clients: Set<number>
  timer: ReturnType<typeof setTimeout> | undefined
}
interface Shared { path: string; model: TextModel; doc: Y.Doc; text: Y.Text; unbind(): void; users: Set<string> }

export function startHost(d: HostDeps): Host {
  const awareness = new Awareness(new Y.Doc())
  const guests = new Map<string, Guest>()
  const docs = new Map<string, Shared>()
  const opening = new Map<string, Promise<Shared | 'binary' | 'tooLarge'>>()
  const listeners = new Set<() => void>()
  const changed = () => listeners.forEach((l) => l())
  let ice: unknown[] = []

  const firstColor = () => {
    const used = new Set([...guests.values()].map((g) => g.color))
    for (let c = 1; c < 8; c++) if (!used.has(c)) return c
    return guests.size % 8
  }

  function remove(id: string): void {
    const g = guests.get(id)
    if (!g) return
    guests.delete(id)
    clearTimeout(g.timer)
    g.peer?.close()
    for (const path of [...g.open]) release(g, path)
    if (g.clients.size) removeAwarenessStates(awareness, [...g.clients], 'left')
    changed()
  }

  function release(g: Guest, path: string): void {
    g.open.delete(path)
    const shared = docs.get(path)
    if (!shared) return
    shared.users.delete(g.id)
    if (shared.users.size) return
    shared.unbind()
    shared.doc.destroy()
    docs.delete(path)
    d.models.drop(path)
  }

  function share(path: string): Promise<Shared | 'binary' | 'tooLarge'> {
    const have = docs.get(path)
    if (have) return Promise.resolve(have)
    let pending = opening.get(path)
    if (!pending) {
      pending = (async () => {
        const model = await d.models.get(path)
        if (typeof model === 'string') return model
        const doc = new Y.Doc()
        const text = doc.getText('t')
        doc.transact(() => text.insert(0, model.getValue()), 'seed')
        const shared: Shared = { path, model, doc, text, unbind: bindText(text, model, {}), users: new Set() }
        doc.on('update', (u: Uint8Array, origin: unknown) => {
          const data = sync.update(u)
          for (const g of guests.values()) if (g !== origin && g.open.has(path)) g.wire?.send({ t: 'sync', path, data })
        })
        docs.set(path, shared)
        return shared
      })().finally(() => opening.delete(path))
      opening.set(path, pending)
    }
    return pending
  }

  async function onMessage(g: Guest, m: Msg): Promise<void> {
    const reply = (msg: Msg) => g.wire?.send(msg)
    switch (m.t) {
      case 'dir': {
        const { id, path } = m
        if (!allowed(path) || (path !== '' && !g.offered.has(path))) return reply({ t: 'dirs', id, entries: { error: 'Not allowed.' } })
        try {
          await d.check(path).catch(() => Promise.reject(new Error('Not allowed.')))
          const entries: DirEntry[] = (await d.fs.readDir(path)).filter((e) => e.name.toLowerCase() !== '.git')
          entries.forEach((e) => g.offered.add(e.path))
          reply({ t: 'dirs', id, entries })
        } catch (e) {
          reply({ t: 'dirs', id, entries: { error: (e as Error).message } })
        }
        return
      }
      case 'open': {
        const { id, path } = m
        if (!allowed(path) || !g.offered.has(path)) return reply({ t: 'opened', id, content: { error: 'Not allowed.' } })
        try {
          await d.check(path).catch(() => Promise.reject(new Error('Not allowed.')))
          const file = await d.fs.read(path)
          if (file.kind !== 'text') return reply({ t: 'opened', id, content: file })
          if (file.text.length > MAX_FILE) return reply({ t: 'opened', id, content: { kind: 'tooLarge', size: file.text.length } })
          const shared = await share(path)
          if (typeof shared === 'string') return reply({ t: 'opened', id, content: shared === 'binary' ? { kind: 'binary' } : { kind: 'tooLarge', size: 0 } })
          if (guests.get(g.id) !== g) {
            // Nobody else has it: let go, or the text stays bound to a model that may be disposed.
            if (!shared.users.size) {
              shared.unbind()
              shared.doc.destroy()
              docs.delete(path)
              d.models.drop(path)
            }
            return
          }
          shared.users.add(g.id)
          g.open.add(path)
          reply({ t: 'opened', id, content: { kind: 'text', text: shared.model.getValue(), eol: file.eol, bom: file.bom, stamp: file.stamp } })
        } catch (e) {
          reply({ t: 'opened', id, content: { error: (e as Error).message } })
        }
        return
      }
      case 'close':
        if (!g.open.has(m.path)) return remove(g.id)
        return release(g, m.path)
      case 'sync': {
        const shared = g.open.has(m.path) ? docs.get(m.path) : undefined
        if (!shared || typeof m.data !== 'string') return remove(g.id)
        try {
          const { reply: answer } = sync.receive(shared.doc, m.data, g)
          if (answer) reply({ t: 'sync', path: m.path, data: answer })
        } catch {
          remove(g.id)
        }
        return
      }
      case 'aware':
        try {
          sync.applyAwareness(awareness, m.data, g)
        } catch {
          remove(g.id)
        }
        return
      case 'save': {
        if (!g.open.has(m.path)) return remove(g.id)
        try {
          reply({ t: 'saved', id: m.id, result: (await d.models.save(m.path)) === 'saved' ? { stamp: '' } : { conflict: true } })
        } catch (e) {
          reply({ t: 'saved', id: m.id, result: { error: (e as Error).message } })
        }
        return
      }
      default:
        remove(g.id)
    }
  }

  async function joiner(id: string, name: string): Promise<void> {
    if (guests.has(id)) return
    const g: Guest = { id, name, color: 0, peer: null, wire: null, offered: new Set(), open: new Set(), clients: new Set(), timer: undefined }
    guests.set(id, g)
    const ok = await Promise.race([
      d.approve(name).catch(() => false),
      new Promise<boolean>((resolve) => (g.timer = setTimeout(() => resolve(false), d.timeouts?.approve ?? 60_000)))
    ])
    clearTimeout(g.timer)
    if (guests.get(id) !== g) return
    d.signaling.send({ type: ok ? 'allow' : 'deny', id })
    if (!ok) return void guests.delete(id)
    const peer = (g.peer = d.accept(ice, (data) => d.signaling.send({ type: 'signal', to: id, data })))
    g.timer = setTimeout(() => remove(id), d.timeouts?.connect ?? 20_000)
    try {
      const channel = await peer.channel
      clearTimeout(g.timer)
      if (guests.get(id) !== g) return channel.close()
      g.color = firstColor()
      g.wire = new Wire(channel, (m) => void onMessage(g, m), () => remove(id))
      channel.onClose(() => remove(id))
      g.wire.send({ t: 'hello', name: d.name, folder: d.folder, you: g.color })
      const everyone = [...awareness.getStates().keys()]
      if (everyone.length) g.wire.send({ t: 'aware', data: sync.awarenessOf(awareness, everyone) })
      changed()
    } catch {
      remove(id)
    }
  }

  const stops: Unsubscribe[] = [
    d.signaling.onMessage((raw) => {
      const m = raw as { type?: string; id?: string; name?: string; from?: string; data?: unknown; servers?: unknown[] }
      if (m.type === 'ice' && Array.isArray(m.servers)) ice = m.servers
      else if (m.type === 'joiner' && m.id && typeof m.name === 'string') void joiner(m.id, m.name)
      else if (m.type === 'signal' && m.from) guests.get(m.from)?.peer?.signal(m.data)
      else if (m.type === 'left' && m.id) remove(m.id)
    }),
    d.fs.onEvent(() => guests.forEach((g) => g.wire?.send({ t: 'changed' })))
  ]
  const onAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    const ids = [...added, ...updated, ...removed]
    const from = [...guests.values()].find((g) => g === origin)
    added.forEach((c) => from?.clients.add(c))
    const data = sync.awarenessOf(awareness, ids)
    for (const g of guests.values()) if (g !== origin) g.wire?.send({ t: 'aware', data })
  }
  awareness.on('update', onAwareness)

  return {
    awareness,
    textOf: (path) => docs.get(path) ?? null,
    people: () => [...guests.values()].filter((g) => g.wire).map(({ id, name, color }) => ({ id, name, color })),
    onPeople: (cb) => (listeners.add(cb), () => void listeners.delete(cb)),
    stop() {
      stops.forEach((s) => s())
      for (const id of [...guests.keys()]) remove(id)
      awareness.off('update', onAwareness)
      awareness.destroy()
    }
  }
}
