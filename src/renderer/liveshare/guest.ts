import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import type { DirEntry, FileContent, FsEvent, MeicodeApi, Unsubscribe, WriteResult } from '../../shared/api'
import { type Channel, type Msg, Wire } from '../../shared/liveshare'
import { adoptText, bindText, type TextModel } from './doc'
import type { Peer, Signaling } from './host'
import * as sync from './sync'

type Fs = MeicodeApi['fs']
export interface GuestDeps {
  signaling: Signaling
  name: string
  dial(ice: unknown[], send: (data: unknown) => void): Peer
  timeouts?: { connect?: number; request?: number }
}
export interface Guest {
  host: { name: string; folder: string }
  color: number
  /** The host's files, as this window's `fs`. */
  fs: Fs
  awareness: Awareness
  /** The shared text of an open document, for drawing cursors. */
  textOf(path: string): { text: Y.Text; doc: Y.Doc } | null
  /** The editor made a model for this document: keep it and the host's text the same. */
  attach(path: string, model: TextModel): void
  /** The editor let go of the document. */
  detach(path: string): void
  leave(): void
  /** Why the session is over, or null. */
  ended(): string | null
  onEnd(cb: (why: string) => void): Unsubscribe
}

const NOT_ALLOWED = 'Not allowed in a shared session.'
type Doc = { doc: Y.Doc; text: Y.Text; unbind: (() => void) | null }

/** Joins a session: resolves once the host let this window in and connected; rejects with the reason. */
export function join(d: GuestDeps): Promise<Guest> {
  const ask = d.timeouts?.request ?? 30_000
  return new Promise((resolve, reject) => {
    let ice: unknown[] = []
    let peer: Peer | null = null
    let wire: Wire | null = null
    let over: string | null = null
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ends = new Set<(why: string) => void>()
    const awareness = new Awareness(new Y.Doc())
    const docs = new Map<string, Doc>()
    const synced = new Map<string, () => void>()
    const opened = new Map<string, Promise<FileContent>>()
    const pending = new Map<number, { resolve(m: Msg): void; reject(e: Error): void }>()
    const watchers = new Set<(e: FsEvent[]) => void>()
    let next = 0
    let host = { name: '', folder: '' }
    let color = 0

    const stop = d.signaling.onMessage((raw) => {
      const m = raw as { type?: string; servers?: unknown[]; data?: unknown }
      if (m.type === 'ice' && Array.isArray(m.servers)) ice = m.servers
      else if (m.type === 'allowed') {
        peer = d.dial(ice, (data) => d.signaling.send({ type: 'signal', data }))
        timer = setTimeout(() => fail('Could not connect to the host.'), d.timeouts?.connect ?? 20_000)
        peer.channel.then(connected, () => fail('Could not connect to the host.'))
      } else if (m.type === 'signal') peer?.signal(m.data)
      else if (m.type === 'denied') fail('The host did not let you in.')
      else if (m.type === 'ended') settled ? end('The session ended.') : fail('The session ended.')
      else if (m.type === 'closed' && !settled) fail('Could not reach the LiveShare server.')
    })
    d.signaling.send({ type: 'hello', name: d.name })

    function fail(why: string): void {
      if (settled) return end(why)
      settled = true
      clearTimeout(timer)
      stop()
      peer?.close()
      reject(new Error(why))
    }

    function connected(channel: Channel): void {
      wire = new Wire(channel, onMessage, () => fail('The connection to the host was lost.'))
      channel.onClose(() => fail('The connection to the host was lost.'))
    }

    function end(why: string): void {
      if (over !== null) return
      over = why
      stop()
      clearTimeout(timer)
      for (const entry of docs.values()) {
        entry.unbind?.()
        entry.doc.destroy()
      }
      docs.clear()
      opened.clear()
      wire = null
      peer?.close()
      awareness.destroy()
      for (const p of pending.values()) p.reject(new Error(why))
      pending.clear()
      ends.forEach((cb) => cb(why))
    }

    function request<T extends Msg>(m: { t: Msg['t'] } & Record<string, unknown>): Promise<T> {
      if (over !== null || !wire) return Promise.reject(new Error(over ?? 'Not connected.'))
      const id = ++next
      return new Promise<T>((res, rej) => {
        const timeout = setTimeout(() => (pending.delete(id), rej(new Error('The host did not answer.'))), ask)
        pending.set(id, { resolve: (r) => (clearTimeout(timeout), res(r as T)), reject: (e) => (clearTimeout(timeout), rej(e)) })
        wire!.send({ ...m, id } as Msg)
      })
    }

    function onMessage(m: Msg): void {
      switch (m.t) {
        case 'hello':
          if (settled) return
          settled = true
          clearTimeout(timer)
          host = { name: m.name, folder: m.folder }
          color = m.you
          resolve(guest)
          return
        case 'dirs':
        case 'opened':
        case 'saved':
          pending.get(m.id)?.resolve(m)
          pending.delete(m.id)
          return
        case 'sync': {
          const entry = docs.get(m.path)
          if (!entry) return
          try {
            const { reply, whole } = sync.receive(entry.doc, m.data, 'host', 4 * sync.MAX_UPDATE)
            if (reply) wire?.send({ t: 'sync', path: m.path, data: reply })
            if (whole) synced.get(m.path)?.()
          } catch {
            fail('The host sent something unreadable.')
          }
          return
        }
        case 'aware':
          try {
            sync.applyAwareness(awareness, m.data, 'host')
          } catch {
            fail('The host sent something unreadable.')
          }
          return
        case 'changed':
          watchers.forEach((w) => w([{ type: 'change', path: '' }]))
      }
    }
    awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin !== 'host') wire?.send({ t: 'aware', data: sync.awarenessOf(awareness, [...added, ...updated, ...removed]) })
    })

    async function openRemote(path: string): Promise<FileContent> {
      const { content } = await request<Extract<Msg, { t: 'opened' }>>({ t: 'open', path })
      if ('error' in content) throw new Error(content.error)
      if (content.kind !== 'text') return content
      const doc = new Y.Doc()
      const text = doc.getText('t')
      docs.set(path, { doc, text, unbind: null })
      doc.on('update', (u: Uint8Array, origin: unknown) => origin !== 'host' && wire?.send({ t: 'sync', path, data: sync.update(u) }))
      const whole = new Promise<void>((res, rej) => {
        const timeout = setTimeout(() => rej(new Error('The host did not answer.')), ask)
        synced.set(path, () => (clearTimeout(timeout), res()))
      })
      wire?.send({ t: 'sync', path, data: sync.step1(doc) })
      await whole
      return { ...content, text: text.toString() }
    }

    const refuse = () => Promise.reject(new Error(NOT_ALLOWED))
    const fs: Fs = {
      async read(path) {
        let p = opened.get(path)
        if (!p) {
          p = openRemote(path)
          opened.set(path, p)
          p.then((c) => c.kind !== 'text' && opened.delete(path), () => opened.delete(path))
        }
        return p
      },
      async write(path): Promise<WriteResult> {
        if (!docs.has(path)) throw new Error('That file is not open.')
        const { result } = await request<Extract<Msg, { t: 'saved' }>>({ t: 'save', path })
        if ('error' in result) throw new Error(result.error)
        // Yjs is the truth here; keeping the stamp the file was opened with means a window focus never reloads over it.
        const content = await opened.get(path)
        return 'stamp' in result ? { stamp: content?.kind === 'text' ? content.stamp : '' } : result
      },
      async readDir(path): Promise<DirEntry[]> {
        const { entries } = await request<Extract<Msg, { t: 'dirs' }>>({ t: 'dir', path })
        if ('error' in entries) throw new Error(entries.error)
        return entries
      },
      mediaUrl: refuse,
      // On this person's own disk.
      saveAs: (...a) => window.meicode.fs.saveAs(...a),
      createFile: refuse,
      createDir: refuse,
      rename: refuse,
      trash: refuse,
      onEvent: (cb) => (watchers.add(cb), () => void watchers.delete(cb))
    }

    const guest: Guest = {
      get host() {
        return host
      },
      get color() {
        return color
      },
      fs,
      awareness,
      textOf: (path) => docs.get(path) ?? null,
      attach(path, model) {
        const entry = docs.get(path)
        if (!entry || entry.unbind) return
        adoptText(model, entry.text)
        entry.unbind = bindText(entry.text, model, {})
      },
      detach(path) {
        const entry = docs.get(path)
        if (!entry) return
        entry.unbind?.()
        entry.doc.destroy()
        docs.delete(path)
        opened.delete(path)
        synced.delete(path)
        wire?.send({ t: 'close', path })
      },
      leave: () => end('You left the session.'),
      ended: () => over,
      onEnd(cb) {
        ends.add(cb)
        return () => void ends.delete(cb)
      }
    }
  })
}
