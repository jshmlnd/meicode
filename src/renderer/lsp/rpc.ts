import type { CancellationToken } from 'monaco-editor/editor/editor.api'

interface Handlers {
  request(method: string, params: unknown): Promise<unknown>
  notify(method: string, params: unknown): void
}

interface Incoming {
  id?: number | string | null
  method?: string
  params?: unknown
  result?: unknown
  error?: { message?: string }
}

/** Questions and answers with one language server. */
export class Rpc {
  private nextId = 1
  private waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private closed: string | null = null

  constructor(
    private send: (message: unknown) => void,
    private handlers: Handlers
  ) {}

  /** Null if it was cancelled. */
  request<T>(method: string, params: unknown, token?: CancellationToken): Promise<T | null> {
    if (this.closed !== null) return Promise.reject(new Error(this.closed))
    if (token?.isCancellationRequested) return Promise.resolve(null)
    const id = this.nextId++
    return new Promise<T | null>((resolve, reject) => {
      const listening = token?.onCancellationRequested(() => {
        if (!this.waiting.delete(id)) return
        this.notify('$/cancelRequest', { id })
        resolve(null)
      })
      const done = <A>(settle: (a: A) => void) => (a: A) => {
        listening?.dispose()
        settle(a)
      }
      this.waiting.set(id, { resolve: done(resolve as (v: unknown) => void), reject: done(reject) })
      this.send({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: unknown): void {
    if (this.closed === null) this.send({ jsonrpc: '2.0', method, params })
  }

  receive(message: unknown): void {
    if (typeof message !== 'object' || message === null) return
    const { id, method, params, result, error } = message as Incoming
    if (typeof method === 'string') {
      if (id === undefined || id === null) return this.hear(method, params)
      void this.answer(id, method, params)
      return
    }
    const asked = typeof id === 'number' ? this.waiting.get(id) : undefined
    if (!asked) return
    this.waiting.delete(id as number)
    if (error) asked.reject(new Error(error.message ?? 'The language server failed.'))
    else asked.resolve(result ?? null)
  }

  private hear(method: string, params: unknown): void {
    try {
      this.handlers.notify(method, params)
    } catch (e) {
      console.error(method, e)
    }
  }

  private async answer(id: number | string, method: string, params: unknown): Promise<void> {
    const reply = (rest: object) => this.closed === null && this.send({ jsonrpc: '2.0', id, ...rest })
    try {
      reply({ result: (await this.handlers.request(method, params)) ?? null })
    } catch (e) {
      const { code = -32603, message } = e as Error & { code?: number }
      reply({ error: { code, message } })
    }
  }

  close(reason: string): void {
    this.closed = reason
    for (const { reject } of this.waiting.values()) reject(new Error(reason))
    this.waiting.clear()
  }
}
