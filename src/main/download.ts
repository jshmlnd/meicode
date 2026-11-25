/** An error that says all there is to say. */
export class Said extends Error {}

export interface Answer {
  status: number
  headers: Headers
  bytes: Uint8Array
}

/** Asks a server for at most `max` bytes, and gives up after `ms` without any. `name` is for what goes wrong. */
export async function download(
  fetch: typeof globalThis.fetch,
  name: string,
  url: string,
  init: RequestInit,
  max: number,
  ms: number
): Promise<Answer> {
  const stop = new AbortController()
  let late = false
  let timer: NodeJS.Timeout | undefined
  const wait = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      late = true
      stop.abort()
    }, ms)
  }
  wait()
  try {
    const signal = init.signal ? AbortSignal.any([init.signal, stop.signal]) : stop.signal
    const response = await fetch(url, { ...init, signal, credentials: 'omit', cache: 'no-store' })
    const reader = response.body?.getReader()
    signal.addEventListener('abort', () => void reader?.cancel().catch(() => {}))
    const chunks: Uint8Array[] = []
    let size = 0
    for (let part = await reader?.read(); part && !part.done; part = await reader!.read()) {
      wait()
      chunks.push(part.value)
      size += part.value.length
      if (size > max) throw new Said(`The answer of ${name} is too large.`)
    }
    // A cancelled body just ends.
    if (signal.aborted) throw new Error()
    return { status: response.status, headers: response.headers, bytes: new Uint8Array(Buffer.concat(chunks, size)) }
  } catch (e) {
    stop.abort()
    if (e instanceof Said) throw e
    throw new Said(late ? `${name} did not answer in time.` : `Could not reach ${name}. ${(e as Error).message}`)
  } finally {
    clearTimeout(timer)
  }
}
