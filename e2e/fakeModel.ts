import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Turn =
  | { text: string; thought?: string }
  | { tool: string; args: object }
  | { tools: { tool: string; args: object }[] }
  | { status: number; message: string }
  | { redirect: string }
  | { hang: true }

/** Speaks like Ollama. Each request takes the next turn; without one it says "Done." */
export async function fakeModel(...turns: Turn[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const requests: { path: string; headers: IncomingMessage['headers']; body: any }[] = []
  const server = createServer((req, res) => {
    let text = ''
    req.on('data', (d: Buffer) => (text += d.toString()))
    req.on('end', () => {
      if (req.url?.startsWith('/v1/models')) {
        res.setHeader('content-type', 'application/json')
        return res.end(JSON.stringify({ data: [{ id: 'fake-1' }, { id: 'fake-2' }] }))
      }
      const body: unknown = text ? JSON.parse(text) : null
      requests.push({ path: req.url ?? '', headers: req.headers, body })
      answer(res, turns.shift() ?? { text: 'Done.' }, (body as { stream?: boolean })?.stream === true)
    })
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    turns,
    requests,
    close: () => {
      server.closeAllConnections()
      server.close()
    }
  }
}

const usage = { prompt_tokens: 1200, completion_tokens: 34, total_tokens: 1234 }

function answer(res: ServerResponse, turn: Turn, stream: boolean): void {
  if ('hang' in turn) return
  if ('redirect' in turn) return void res.writeHead(307, { location: turn.redirect }).end()
  if ('status' in turn) {
    res.writeHead(turn.status, { 'content-type': 'application/json' })
    return void res.end(JSON.stringify({ error: { message: turn.message } }))
  }
  const calls = 'tool' in turn ? [turn] : 'tools' in turn ? turn.tools : []
  const tool_calls = calls.map((c, index) => ({
    index, id: `call-${Math.random()}`, type: 'function', function: { name: c.tool, arguments: JSON.stringify(c.args) }
  }))
  const message = 'text' in turn ? { role: 'assistant', content: turn.text } : { role: 'assistant', content: null, tool_calls }
  const finish_reason = 'text' in turn ? 'stop' : 'tool_calls'
  const head = { id: 'x', created: 1, model: 'fake-1' }
  if (!stream) {
    res.setHeader('content-type', 'application/json')
    return void res.end(JSON.stringify({ ...head, object: 'chat.completion', choices: [{ index: 0, message, finish_reason }], usage }))
  }
  res.setHeader('content-type', 'text/event-stream')
  const part = (delta: object, finish: string | null = null, extra = {}) =>
    res.write(`data: ${JSON.stringify({ ...head, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`)
  if ('text' in turn && turn.thought) part({ role: 'assistant', reasoning_content: turn.thought })
  part(message)
  part({}, finish_reason, { usage })
  res.end('data: [DONE]\n\n')
}
