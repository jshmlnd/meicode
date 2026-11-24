import type { ProviderId } from '../../shared/ai'
import { errorText } from '../errors'

/** A fetch that goes through the main process, which holds the key. */
export const proxyFetch =
  (provider: ProviderId): typeof fetch =>
  async (input, init) => {
    const { ai } = window.meicode
    const signal = init?.signal
    signal?.throwIfAborted()
    const id = crypto.randomUUID()
    let controller!: ReadableStreamDefaultController<Uint8Array>
    let fail!: (e: unknown) => void
    const failed = new Promise<never>((_, reject) => (fail = reject))
    failed.catch(() => {})
    const stop = () => {
      stopChunks()
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      stop()
      ai.abort(id)
      fail(signal!.reason)
      controller.error(signal!.reason)
    }
    const body = new ReadableStream<Uint8Array>({
      start: (c) => void (controller = c),
      cancel: () => {
        stop()
        ai.abort(id)
      }
    })
    // Before asking, so no chunk is missed.
    const stopChunks = ai.onChunk((from, chunk, error) => {
      if (from !== id) return
      if (chunk) return controller.enqueue(chunk)
      stop()
      if (error === undefined) controller.close()
      else controller.error(new Error(error))
    })
    signal?.addEventListener('abort', onAbort)
    try {
      const { status, headers } = await Promise.race([
        ai.fetch({
          id,
          provider,
          url: String(input),
          method: init?.method === 'POST' ? 'POST' : 'GET',
          headers: Object.fromEntries(new Headers(init?.headers)),
          body: init?.body as string | undefined
        }),
        failed
      ])
      return new Response([204, 205, 304].includes(status) ? null : body, { status, headers })
    } catch (e) {
      stop()
      throw signal?.aborted ? e : new Error(errorText(e))
    }
  }
