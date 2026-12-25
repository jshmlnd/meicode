import type { Readable, Writable } from 'node:stream'

export type Json = Record<string, unknown>
export const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

export interface DapHandlers {
  onEvent(name: string, body: Json): void
  /** Something the debugger asks of meicode. */
  onRequest(command: string, args: Json): unknown
  onClose(): void
}

const BREAK = '\r\n\r\n'

/** One conversation in the Debug Adapter Protocol. */
export class Dap {
  private seq = 1
  private rest: Buffer = Buffer.alloc(0)
  private readonly waiting = new Map<number, { resolve: (body: Json) => void; reject: (e: Error) => void }>()
  private closed = false

  constructor(input: Readable, private readonly output: Writable, private readonly on: DapHandlers) {
    input.on('data', (chunk: Buffer) => this.read(chunk))
    for (const event of ['close', 'end', 'error']) input.on(event, () => this.close())
    output.on('error', () => this.close())
  }

  request(command: string, args: Json = {}): Promise<Json> {
    if (this.closed) return Promise.reject(new Error('The debugger has stopped.'))
    const seq = this.send({ type: 'request', command, arguments: args })
    return new Promise((resolve, reject) => this.waiting.set(seq, { resolve, reject }))
  }

  private send(message: Json): number {
    const seq = this.seq++
    const body = Buffer.from(JSON.stringify({ seq, ...message }))
    if (!this.closed) this.output.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}${BREAK}`), body]))
    return seq
  }

  private read(chunk: Buffer): void {
    this.rest = Buffer.concat([this.rest, chunk])
    for (;;) {
      const at = this.rest.indexOf(BREAK)
      if (at < 0) return
      const length = Number(/content-length: *(\d+)/i.exec(this.rest.toString('latin1', 0, at))?.[1])
      const start = at + BREAK.length
      if (!Number.isInteger(length)) return this.close()
      if (this.rest.length < start + length) return
      const text = this.rest.toString('utf8', start, start + length)
      this.rest = this.rest.subarray(start + length)
      let message: unknown
      try {
        message = JSON.parse(text)
      } catch {
        return this.close()
      }
      if (isObject(message)) this.take(message)
    }
  }

  private take(m: Json): void {
    const body = isObject(m['body']) ? m['body'] : {}
    if (m['type'] === 'event') return this.on.onEvent(String(m['event']), body)
    if (m['type'] === 'response') {
      const asked = this.waiting.get(m['request_seq'] as number)
      this.waiting.delete(m['request_seq'] as number)
      if (m['success']) asked?.resolve(body)
      else asked?.reject(new Error(problem(m)))
      return
    }
    if (m['type'] !== 'request') return
    const command = String(m['command'])
    const answer = (extra: Json) => this.send({ type: 'response', request_seq: m['seq'], command, ...extra })
    Promise.resolve()
      .then(() => this.on.onRequest(command, isObject(m['arguments']) ? m['arguments'] : {}))
      .then(
        (result) => answer({ success: true, body: result ?? {} }),
        (e: unknown) => answer({ success: false, message: e instanceof Error ? e.message : String(e) })
      )
  }

  private close(): void {
    if (this.closed) return
    this.closed = true
    for (const { reject } of this.waiting.values()) reject(new Error('The debugger has stopped.'))
    this.waiting.clear()
    this.on.onClose()
  }
}

/** What went wrong, with the values the debugger left out of its text. */
function problem(m: Json): string {
  const error = isObject(m['body']) && isObject(m['body']['error']) ? m['body']['error'] : {}
  const values = isObject(error['variables']) ? error['variables'] : {}
  const text = typeof error['format'] === 'string' ? error['format'].replace(/\{(\w+)\}/g, (all, key: string) => String(values[key] ?? all)) : ''
  return text || String(m['message'] ?? 'The debugger refused.')
}
