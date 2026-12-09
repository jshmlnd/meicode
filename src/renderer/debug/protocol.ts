const TIMEOUT = 30_000

interface Message {
  type?: string
  seq?: number
  command?: string
  arguments?: unknown
  event?: string
  body?: unknown
  request_seq?: number
  success?: boolean
  message?: string
}

interface Handlers {
  event(name: string, body: any): void
  /** A request of the adapter; what it returns is the answer's body. */
  request(command: string, args: any): Promise<unknown>
}

/** js-debug and debugpy put the text of a failure in different places. */
function reason({ message, body, command }: Message): string {
  const error = (body as { error?: { format?: string; variables?: Record<string, string> } } | undefined)?.error
  const format = error?.format?.replace(/\{(\w+)\}/g, (all, name: string) => error.variables?.[name] ?? all)
  return format ?? message ?? `${command} failed.`
}

/** One connection to a debug adapter. */
export class Dap {
  private seq = 1
  private waiting = new Map<number, (m: Message | Error) => void>()
  private closed: string | null = null

  constructor(
    private send: (message: unknown) => void,
    private handlers: Handlers
  ) {}

  request<T = any>(command: string, args?: unknown, ms = TIMEOUT): Promise<T> {
    if (this.closed !== null) return Promise.reject(new Error(this.closed))
    const seq = this.seq++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(seq)
        reject(new Error(`The debug adapter did not answer ${command}.`))
      }, ms)
      this.waiting.set(seq, (m) => {
        clearTimeout(timer)
        this.waiting.delete(seq)
        if (m instanceof Error) reject(m)
        else if (m.success) resolve((m.body ?? {}) as T)
        else reject(new Error(reason(m)))
      })
      this.send({ seq, type: 'request', command, arguments: args })
    })
  }

  receive(message: unknown): void {
    const m = (message ?? {}) as Message
    if (m.type === 'response') return void this.waiting.get(m.request_seq!)?.(m)
    if (m.type === 'event') return this.handlers.event(m.event!, m.body ?? {})
    if (m.type === 'request') void this.answer(m)
  }

  private async answer({ seq, command, arguments: args }: Message): Promise<void> {
    const reply = (rest: object) =>
      this.closed === null && this.send({ seq: this.seq++, type: 'response', request_seq: seq, command, ...rest })
    try {
      reply({ success: true, body: await this.handlers.request(command!, args) })
    } catch (e) {
      reply({ success: false, message: (e as Error).message })
    }
  }

  close(why: string): void {
    this.closed = why
    for (const done of [...this.waiting.values()]) done(new Error(why))
  }
}
