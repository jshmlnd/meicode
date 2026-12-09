import type { DirEntry, FileContent, WriteResult } from './api'

/** What host and guests say to each other over the data channel. `sync` and `aware` carry y-protocols messages in base64. */
export type Msg =
  | { t: 'hello'; name: string; folder: string; you: number } // host → guest, once connected: the host's name, folder, and the guest's color
  | { t: 'dir'; id: number; path: string }
  | { t: 'dirs'; id: number; entries: DirEntry[] | { error: string } }
  | { t: 'open'; id: number; path: string }
  | { t: 'opened'; id: number; content: FileContent | { error: string } }
  | { t: 'close'; path: string }
  | { t: 'sync'; path: string; data: string }
  | { t: 'aware'; data: string }
  | { t: 'save'; id: number; path: string }
  | { t: 'saved'; id: number; result: WriteResult | { error: string } }
  | { t: 'changed' } // something on the host's disk changed: look again

export interface Channel {
  send(text: string): void
  onMessage(cb: (text: string) => void): void
  onClose(cb: () => void): void
  close(): void
  buffered(): number
}

export const PART = 16 * 1024
const MAX_PARTS = 1024
const MAX_OPEN = 8
const FULL = 1024 * 1024

let counter = 0

/** The text cut into parts that each fit one channel message; a part starts with `id|index|count|`. */
export function split(text: string): string[] {
  const id = (counter++).toString(36)
  const pieces: string[] = []
  let start = 0
  do {
    let end = Math.min(start + PART, text.length)
    // Never between the two halves of one character.
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--
    pieces.push(text.slice(start, end))
    start = end
  } while (start < text.length)
  return pieces.map((p, i) => `${id}|${i}|${pieces.length}|${p}`)
}

export class Joiner {
  private open = new Map<string, { parts: (string | undefined)[]; left: number }>()
  /** The whole text once its last part is in. */
  push(part: string): string | null {
    const m = /^([0-9a-z]+)\|(\d+)\|(\d+)\|/.exec(part)
    if (!m) throw new Error('broken part')
    const [id, i, n] = [m[1]!, Number(m[2]), Number(m[3])]
    if (n < 1 || n > MAX_PARTS || i >= n || part.length > PART + 64) throw new Error('broken part')
    let entry = this.open.get(id)
    if (!entry) {
      if (this.open.size >= MAX_OPEN) throw new Error('too many unfinished messages')
      this.open.set(id, (entry = { parts: new Array(n).fill(undefined), left: n }))
    }
    if (entry.parts.length !== n || entry.parts[i] !== undefined) throw new Error('broken part')
    entry.parts[i] = part.slice(m[0].length)
    if (--entry.left > 0) return null
    this.open.delete(id)
    return entry.parts.join('')
  }
}

/** Messages over a channel, whole, in order, and not faster than it takes them. */
export class Wire {
  private queue: string[] = []
  private waiting = false
  constructor(private channel: Channel, onMessage: (m: Msg) => void, onBad: () => void) {
    const joiner = new Joiner()
    channel.onMessage((text) => {
      try {
        const whole = joiner.push(text)
        if (whole === null) return
        const m = JSON.parse(whole)
        if (!m || typeof m.t !== 'string') throw new Error('not a message')
        onMessage(m)
      } catch {
        onBad()
      }
    })
  }
  send(m: Msg): void {
    this.queue.push(...split(JSON.stringify(m)))
    this.pump()
  }
  private pump(): void {
    while (this.queue.length && this.channel.buffered() < FULL) this.channel.send(this.queue.shift()!)
    if (this.queue.length && !this.waiting) {
      this.waiting = true
      setTimeout(() => ((this.waiting = false), this.pump()), 20)
    }
  }
}
