import type { LanguageModel } from 'ai'
import type { Converse, CopilotTool, Progress, ToolCall } from './copilot'

type Model = Extract<Exclude<LanguageModel, string>, { specificationVersion: 'v3' }>
type Options = Parameters<Model['doStream']>[0]
type Prompt = Options['prompt']
type Part = Awaited<ReturnType<Model['doStream']>>['stream'] extends ReadableStream<infer P> ? P : never

/** Copilot has tools with the same names. */
const PREFIX = 'meicode_'

const toolsOf = (tools: Options['tools']): CopilotTool[] =>
  (tools ?? []).flatMap((t) => {
    if (t.type !== 'function') return []
    const { properties = {}, required = [] } = t.inputSchema
    return [{
      name: PREFIX + t.name,
      description: t.description ?? t.name,
      // Every property has to say what it is for.
      inputSchema: {
        type: 'object',
        properties: Object.fromEntries(Object.entries(properties).map(([name, p]) => [name, { type: 'string', description: name, ...(p as object) }])),
        required
      }
    }]
  })

/**
 * The chat as questions and answers.
 * shortcut: earlier tool calls are left out, so Copilot reads a file again when it needs it; keep its conversation open if that costs too much
 */
export function turnsOf(prompt: Prompt): { request: unknown; response?: string }[] {
  const turns: { request: ({ type: 'text'; text: string } | { type: 'image_url'; imageUrl: { url: string } })[]; response?: string }[] = []
  let system = ''
  for (const m of prompt) {
    if (m.role === 'system') system += `${m.content}\n\n`
    else if (m.role === 'user') {
      const request = m.content.map((p) => {
        if (p.type === 'text') return { type: 'text' as const, text: p.text }
        if (!p.mediaType.startsWith('image/')) throw new Error('GitHub Copilot can only read text and images. Take the other files out, or pick another model.')
        const data = typeof p.data === 'string' ? `data:${p.mediaType};base64,${p.data}` : p.data instanceof URL ? p.data.href : null
        if (!data) throw new Error('This image cannot be sent to GitHub Copilot.')
        return { type: 'image_url' as const, imageUrl: { url: data } }
      })
      turns.push({ request })
    } else if (m.role === 'assistant' && turns.length > 0) {
      const text = m.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n')
      if (text) turns.at(-1)!.response = [turns.at(-1)!.response, text].filter(Boolean).join('\n')
    }
  }
  if (system) turns[0]?.request.unshift({ type: 'text', text: system })
  // Text alone is sent as text.
  return turns.map((t) => ({ ...t, request: t.request.every((p) => p.type === 'text') ? t.request.map((p) => p.text).join('\n') : t.request }))
}

type Event = { text: string } | { call: ToolCall } | { end: Error | null }
type Reply = { text: string; failed: boolean }

/** One question to Copilot. It goes on by itself, and waits whenever it wants a tool to be run. */
class Turn {
  private events: Event[] = []
  private wake: (() => void) | null = null
  private waiting = new Map<string, (reply: Reply) => void>()
  private used = 0
  private context: number | undefined
  private written: number | undefined
  private cancel: () => void

  constructor(model: string, { prompt, tools, abortSignal }: Options, converse: Converse) {
    const own = toolsOf(tools)
    const turns = turnsOf(prompt)
    if (own.length > 0) turns.at(-1)!.request = noted(turns.at(-1)!.request)
    const { done, cancel } = converse(
      { model, turns, tools: own },
      { progress: (p) => this.hear(p), tool: (call) => new Promise((resolve) => (this.waiting.set(call.toolCallId, resolve), this.push({ call }))) }
    )
    this.cancel = () => {
      cancel()
      this.finish(new Error('Stopped.'))
    }
    if (abortSignal?.aborted) this.cancel()
    abortSignal?.addEventListener('abort', this.cancel, { once: true })
    done.then(() => this.finish(null), (e: Error) => this.finish(e)).finally(() => abortSignal?.removeEventListener('abort', this.cancel))
  }

  private push(event: Event): void {
    this.events.push(event)
    this.wake?.()
  }

  private finish(end: Error | null): void {
    for (const reply of this.waiting.values()) reply({ text: 'Stopped.', failed: true })
    this.waiting.clear()
    this.push({ end })
  }

  private hear(p: Progress): void {
    this.used = p.contextSize?.totalUsedTokens ?? this.used
    this.context = p.contextSize?.totalTokenLimit ?? this.context
    this.written = p.tokenUsage?.completionTokens ?? this.written
    const text = (p.reply ?? '') + (p.editAgentRounds ?? []).map((r) => r.reply ?? '').join('')
    if (text) this.push({ text })
    if (p.error) this.finish(new Error(p.error.message || 'GitHub Copilot failed.'))
  }

  /** Whether these were the tools it waits for. */
  answer(prompt: Prompt): boolean {
    let any = false
    for (const p of prompt.flatMap((m) => (m.role === 'tool' ? m.content : []))) {
      if (p.type !== 'tool-result') continue
      const reply = this.waiting.get(p.toolCallId)
      if (!reply) continue
      any = true
      this.waiting.delete(p.toolCallId)
      const { output: o } = p
      const text = 'value' in o ? (typeof o.value === 'string' ? o.value : JSON.stringify(o.value)) : 'The user did not allow this.'
      reply({ text, failed: o.type.startsWith('error') || o.type === 'execution-denied' })
    }
    return any
  }

  /** What it says until it wants a tool, or is done. */
  stream(): ReadableStream<Part> {
    const id = crypto.randomUUID()
    let open = false
    return new ReadableStream<Part>({
      start: (c) => c.enqueue({ type: 'stream-start', warnings: [] }),
      pull: async (c) => {
        while (this.events.length === 0) await new Promise<void>((resolve) => (this.wake = resolve))
        const event = this.events.shift()!
        if ('text' in event) {
          if (!open) c.enqueue({ type: 'text-start', id })
          open = true
          return c.enqueue({ type: 'text-delta', id, delta: event.text })
        }
        if (open) c.enqueue({ type: 'text-end', id })
        const error = 'end' in event ? event.end : null
        if (error) c.enqueue({ type: 'error', error })
        if ('call' in event) {
          const { toolCallId, name, input } = event.call
          c.enqueue({ type: 'tool-call', toolCallId, toolName: name.replace(PREFIX, ''), input: JSON.stringify(input ?? {}) })
        }
        const unified = error ? 'error' : 'call' in event ? 'tool-calls' : 'stop'
        c.enqueue({
          type: 'finish',
          finishReason: { unified, raw: unified },
          ...(this.context && { providerMetadata: { copilot: { context: this.context } } }),
          usage: {
            inputTokens: { total: this.used, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
            outputTokens: { total: this.written, text: undefined, reasoning: undefined }
          }
        })
        c.close()
      }
    })
  }
}

const NOTE = `\n\n(Meicode's tools have names that begin with ${PREFIX} here.)`
const noted = (request: unknown) => (typeof request === 'string' ? request + NOTE : [...(request as object[]), { type: 'text', text: NOTE }])

/** Copilot as a model. Made anew for every run. */
export function copilotModel(id: string, converse: Converse): Model {
  let turn: Turn | null = null
  return {
    specificationVersion: 'v3',
    provider: 'copilot',
    modelId: id,
    supportedUrls: {},
    doGenerate: () => Promise.reject(new Error('Not used: Meicode streams every answer.')),
    async doStream(options) {
      if (!turn?.answer(options.prompt)) turn = new Turn(id, options, converse)
      return { stream: turn.stream() }
    }
  }
}
