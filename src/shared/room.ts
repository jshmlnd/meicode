// No imports: the Cloudflare Worker, Node and the tests all load this file.
export interface Socket { send(text: string): void; close(): void }

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const newCode = (randomInt: (max: number) => number): string =>
  Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')

const MAX_MESSAGE = 64 * 1024
const clean = (name: unknown): string =>
  String(name).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40).trim() || 'guest'

interface Guest { s: Socket; name: string | null; allowed: boolean }

/** Introduces a host and its guests. It only passes approvals and connection offers on. */
export class Room {
  private host: Socket | null = null
  private ended = false
  private next = 0
  private guests = new Map<string, Guest>()
  private limits: { guests?: number; pending?: number }
  // Not a parameter property: Node strips types but does not run those.
  constructor(limits: { guests?: number; pending?: number } = {}) {
    this.limits = limits
  }

  attachHost(s: Socket): boolean {
    if (this.ended || this.host) return false
    this.host = s
    return true
  }

  attachGuest(s: Socket): string | null {
    if (this.ended || !this.host) return null
    const all = [...this.guests.values()]
    if (all.length >= (this.limits.guests ?? 8) || all.filter((g) => !g.allowed).length >= (this.limits.pending ?? 4)) return null
    const id = String(++this.next)
    this.guests.set(id, { s, name: null, allowed: false })
    return id
  }

  receive(from: 'host' | string, text: string): void {
    let m: any
    try {
      m = text.length > MAX_MESSAGE ? null : JSON.parse(text)
    } catch {
      m = null
    }
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return this.drop(from)
    if (from === 'host') return this.fromHost(m)
    const g = this.guests.get(from)
    if (!g) return
    if (m.type === 'hello' && g.name === null) {
      g.name = clean(m.name)
      this.tell(this.host, { type: 'joiner', id: from, name: g.name })
    } else if (m.type === 'signal' && g.allowed) {
      this.tell(this.host, { type: 'signal', from, data: m.data })
    } else if (m.type !== 'signal') this.drop(from)
  }

  private fromHost(m: any): void {
    const g = typeof (m.id ?? m.to) === 'string' ? this.guests.get(m.id ?? m.to) : undefined
    if (m.type === 'allow' && g && g.name !== null && !g.allowed) {
      g.allowed = true
      this.tell(g.s, { type: 'allowed' })
    } else if (m.type === 'deny' && g) {
      this.tell(g.s, { type: 'denied' })
      g.s.close()
      this.guests.delete(m.id)
    } else if (m.type === 'signal' && g?.allowed) this.tell(g.s, { type: 'signal', data: m.data })
    else if (!['allow', 'deny', 'signal'].includes(m.type)) this.drop('host')
  }

  detach(from: 'host' | string): void {
    if (from === 'host') {
      if (!this.host) return
      this.host = null
      this.ended = true
      for (const g of this.guests.values()) {
        this.tell(g.s, { type: 'ended' })
        g.s.close()
      }
      this.guests.clear()
      return
    }
    const g = this.guests.get(from)
    if (!g) return
    this.guests.delete(from)
    if (g.name !== null) this.tell(this.host, { type: 'left', id: from })
  }

  private drop(from: 'host' | string): void {
    const s = from === 'host' ? this.host : this.guests.get(from)?.s
    this.detach(from)
    s?.close()
  }

  private tell(s: Socket | null, message: object): void {
    s?.send(JSON.stringify(message))
  }
}
