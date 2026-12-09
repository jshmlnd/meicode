import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { applyAwarenessUpdate, type Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as protocol from 'y-protocols/sync'
import type * as Y from 'yjs'

/** The y-protocols messages, as the text that goes over the data channel. */
export const MAX_UPDATE = 1024 * 1024

export function toText(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
const toBytes = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

const write = (f: (e: encoding.Encoder) => void): string => {
  const e = encoding.createEncoder()
  f(e)
  return toText(encoding.toUint8Array(e))
}

export const step1 = (doc: Y.Doc): string => write((e) => protocol.writeSyncStep1(e, doc))
export const update = (u: Uint8Array): string => write((e) => protocol.writeUpdate(e, u))

/** Takes a message in; `limit` is the most it may hold (bytes). Returns the answer to send, if any, and whether it was the other side's whole state. Throws on a message that is too big or broken. */
export function receive(doc: Y.Doc, data: string, origin: unknown, limit = MAX_UPDATE): { reply: string | null; whole: boolean } {
  if (data.length > limit * 1.4) throw new Error('update too big')
  const decoder = decoding.createDecoder(toBytes(data))
  const encoder = encoding.createEncoder()
  const type = protocol.readSyncMessage(decoder, encoder, doc, origin)
  return { reply: encoding.length(encoder) > 1 ? toText(encoding.toUint8Array(encoder)) : null, whole: type === protocol.messageYjsSyncStep2 }
}

export const awarenessOf = (aw: Awareness, clients: number[]): string => toText(encodeAwarenessUpdate(aw, clients))
export const applyAwareness = (aw: Awareness, data: string, origin: unknown): void => {
  if (data.length > MAX_UPDATE) throw new Error('update too big')
  applyAwarenessUpdate(aw, toBytes(data), origin)
}
