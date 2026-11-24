import { APICallError } from 'ai'
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test'
import { beforeEach, expect, test, vi } from 'vitest'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Parts = any[]
let turns: (Parts | Error | 'hang')[] = []
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const prompts: any[] = []
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const options: any[] = []
const log: string[] = []
const model = new MockLanguageModelV3({
  doStream: async ({ prompt, abortSignal, providerOptions }) => {
    prompts.push(prompt)
    options.push(providerOptions)
    log.push('request')
    const turn = turns.shift() ?? say('Done.')
    if (turn instanceof Error) throw turn
    abortSignal!.throwIfAborted() // as fetch does
    if (turn === 'hang') return new Promise((_, reject) => abortSignal!.addEventListener('abort', () => reject(abortSignal!.reason)))
    return { stream: simulateReadableStream({ chunks: [{ type: 'stream-start', warnings: [] }, ...turn] }) }
  }
})
vi.mock('./models', async () => {
  const { create } = await import('zustand')
  return { languageModel: async () => model, useChoice: create(() => ({ agent: { provider: 'ollama', id: 'fake' } })) }
})
const { useAgent } = await import('./state')
const { again, answer, newChat, send, stop } = await import('./run')

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } }
const finish = (unified: string) => ({ type: 'finish', finishReason: { unified, raw: unified }, usage })
const say = (text: string): Parts => [
  { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: text }, { type: 'text-end', id: 't' }, finish('stop')
]
let n = 0
const tool = (toolName: string, input: object): Parts => [
  { type: 'tool-call', toolCallId: `c${n++}`, toolName, input: JSON.stringify(input) }, finish('tool-calls')
]

let begin: () => Promise<string>
let endCommand: (r: { code: number | null; output: string }) => void
beforeEach(() => {
  newChat()
  turns = []
  prompts.length = log.length = 0
  begin = async () => 'git:1'
  vi.stubGlobal('window', {
    meicode: {
      workspace: { root: async () => 'E:\\repo' },
      agent: {
        begin: () => (log.push('begin'), begin()),
        changes: async () => [],
        command: async () => 'ask',
        run: () => (log.push('run'), new Promise((r) => (endCommand = r))),
        stop: () => (log.push('stop'), endCommand?.({ code: null, output: '' })),
        edit: async () => 'a.txt'
      },
      skills: { list: async () => [], load: async () => ({ text: '', dir: '', files: [] }) }
    }
  })
})
const s = () => useAgent.getState()
const done = () => vi.waitFor(() => expect(s().running).toBe(false))
const last = () => s().messages.at(-1)!
const text = () => last().parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')
const askedId = async () => {
  await vi.waitFor(() => expect(Object.keys(s().asked).length).toBe(1))
  return Object.keys(s().asked)[0]!
}
/** A valid history: every tool call of the request has its result. */
const complete = () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const content = prompts.at(-1)!.flatMap((m: any) => (Array.isArray(m.content) ? m.content : []))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ids = (type: string) => content.filter((p: any) => p.type === type).map((p: any) => p.toolCallId).sort()
  expect(ids('tool-call')).toEqual(ids('tool-result'))
}

test('a run saves one checkpoint first, then answers', async () => {
  turns = [tool('edit_file', { path: 'a.txt', find: 'a', replace: 'b' }), say('All *done*')]
  await send('do it', [])
  await done()
  expect(log).toEqual(['begin', 'request', 'request'])
  expect(text()).toBe('All *done*')
  expect(s().messages.map((m) => m.role)).toEqual(['user', 'assistant'])
  expect(new Set(s().messages.map((m) => m.id)).size).toBe(2)
  expect(s().checkpoints).toEqual({ [s().messages[0]!.id]: 'git:1' })
  expect(last().metadata).toMatchObject({ usage: { inputTokens: 10 } })
  expect(s().error).toBeNull()
})

test('without a checkpoint nothing is sent', async () => {
  begin = () => Promise.reject(new Error("Error invoking remote method 'agent:begin': Error: disk full"))
  await expect(send('do it', [])).rejects.toThrow(/^disk full$/)
  expect([s().running, s().messages, s().status, log]).toEqual([false, [], null, ['begin']])
})

test('a question is asked again, or changed, without what came after it', async () => {
  turns = [say('one'), say('two'), say('three'), say('four')]
  await send('a', [])
  await done()
  await send('b', [])
  await done()
  const [a, , b, two] = s().messages
  await again(two!.id)
  await done()
  expect(s().messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  expect([s().messages[2]!.parts, text()]).toEqual([b!.parts, 'three'])
  await again(a!.id, 'c')
  await done()
  expect([s().messages.length, s().messages[0]!.parts, text()]).toEqual([2, [{ type: 'text', text: 'c' }], 'four'])
})

test('a message is refused while one is running', async () => {
  turns = ['hang']
  await send('one', [])
  await expect(send('two', [])).rejects.toThrow('The agent is still working.')
  stop()
  await done()
  expect(s().messages.length).toBe(1)
})

test('a command runs after the yes', async () => {
  turns = [tool('run_command', { command: 'npm test' }), say('ok')]
  await send('go', [])
  const id = await askedId()
  expect(s().asked[id]).toEqual({ kind: 'command', command: 'npm test' })
  expect(log).not.toContain('run')
  answer(id, 'run')
  expect(s().asked).toEqual({})
  await vi.waitFor(() => expect(log).toContain('run'))
  endCommand({ code: 0, output: 'fine' })
  await done()
  expect(text()).toBe('ok')
})

test.each([
  ['a question', () => tool('ask_user', { question: 'Which?' })],
  ['a command prompt', () => tool('run_command', { command: 'x' })]
])('Stop during %s', async (_name, turn) => {
  turns = [turn()]
  await send('go', [])
  const id = await askedId()
  stop()
  await done()
  expect(s().asked).toEqual({})
  expect(log).not.toContain('run')
  expect(s().error).toBeNull()
  // A late click changes nothing.
  answer(id, 'run')
  await send('next', [])
  await done()
  expect(log).not.toContain('run')
  expect(text()).toBe('Done.')
  complete()
})

test('Stop during a command ends it', async () => {
  turns = [tool('run_command', { command: 'x' })]
  await send('go', [])
  answer(await askedId(), 'run')
  await vi.waitFor(() => expect(log).toContain('run'))
  stop()
  await done()
  expect(log).toContain('stop')
  await send('next', [])
  await done()
  complete()
})

test('Stop while the checkpoint is being saved', async () => {
  let saved!: (id: string) => void
  begin = () => new Promise((r) => (saved = r))
  const sending = send('go', [])
  expect(s().status).toBe('Saving a checkpoint…')
  stop()
  saved('git:1')
  await expect(sending).rejects.toThrow()
  expect([s().running, s().messages.length, log]).toEqual([false, 0, ['begin']])
})

test('a refused key is shown, and the next message works', async () => {
  turns = [new APICallError({ message: 'Incorrect API key', url: 'x', requestBodyValues: {}, statusCode: 401, isRetryable: false })]
  await send('go', [])
  await done()
  expect(s().error).toBe('Incorrect API key (401)')
  await send('again', [])
  expect(s().error).toBeNull()
  await done()
  expect(text()).toBe('Done.')
})

test('a connection lost in the middle of a tool call leaves a valid history', async () => {
  turns = [
    tool('edit_file', { path: 'a.txt', find: 'a', replace: 'b' }),
    [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'half' }, { type: 'error', error: new Error('connection lost') }, finish('error')]
  ]
  await send('go', [])
  await done()
  expect(s().error).toBe('connection lost')
  await send('again', [])
  await done()
  complete()
  expect(text()).toBe('Done.')
})

test('a call with wrong input does not end the run', async () => {
  turns = [tool('edit_file', { path: 5 }), say('sorry')]
  await send('go', [])
  await done()
  expect([text(), s().error]).toEqual(['sorry', null])
  complete()
})

test('a run that never ends is ended', async () => {
  turns = Array.from({ length: 120 }, () => tool('edit_file', { path: 'a.txt', find: 'a', replace: 'b' }))
  await send('go', [])
  await vi.waitFor(() => expect(s().running).toBe(false), 20_000)
  expect(s().error).toBe('Stopped after 100 steps. Send "continue" to go on.')
  expect(prompts.length).toBe(100)
}, 30_000)

test('a new chat stops the run, which then changes nothing', async () => {
  turns = ['hang']
  await send('one', [])
  newChat()
  expect([s().running, s().messages, s().checkpoints]).toEqual([false, [], {}])
  turns = [say('second')]
  await send('two', [])
  await done()
  expect(s().messages.length).toBe(2)
  expect(text()).toBe('second')
})

test('attachments: text goes in as text, pictures as files, the rest is refused', async () => {
  const file = (name: string, mediaType: string, bytes: string | Uint8Array) => ({
    type: 'file' as const, filename: name, mediaType, url: `data:${mediaType};base64,${Buffer.from(bytes as string).toString('base64')}`
  })
  await send('look', [file('a.ts', 'video/mp2t', 'const ü = 1'), file('p.png', 'image/png', new Uint8Array([1, 0, 2])), file('s.svg', 'image/svg+xml', '<svg/>')])
  await done()
  expect(s().messages[0]!.parts).toMatchObject([
    { type: 'text', text: 'look' },
    { type: 'text', text: '<file name="a.ts">\nconst ü = 1\n</file>' },
    { type: 'file', mediaType: 'image/png' },
    { type: 'text', text: '<file name="s.svg">\n<svg/>\n</file>' }
  ])
  for (const bad of [
    file('x.zip', 'application/zip', new Uint8Array([80, 0, 255])), file('big.txt', 'text/plain', 'x'.repeat(200_001)),
    file('big.png', 'image/png', 'x'.repeat(10_000_001))
  ]) {
    await expect(send('look', [bad])).rejects.toThrow(bad.filename)
    expect(s().running).toBe(false)
  }
})

test('a call that was cut off goes back to the model as a valid one', async () => {
  turns = [
    [{ type: 'tool-call', toolCallId: 'cut', toolName: 'edit_file', input: '{"path": "a' }, finish('tool-calls')], say('sorry'), say('fine')
  ]
  await send('go', [])
  await done()
  expect(text()).toBe('sorry')
  await send('more', [])
  await done()
  expect(prompts.length).toBe(3)
  for (const prompt of prompts.slice(1)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const call = prompt.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).find((c: any) => c.type === 'tool-call')
    expect(call.input).toEqual({})
  }
  complete()
})

test('OpenAI keeps nothing, so no later request can refer to what it does not have', async () => {
  await send('go', [])
  await done()
  expect(options.at(-1).openai).toEqual({ store: false })
})

test('a thought that was cut off is not sent again', async () => {
  turns = [tool('edit_file', { path: 'a.txt', find: 'a', replace: 'b' }), [{ type: 'reasoning-start', id: 'r', providerMetadata: { openai: { itemId: 'rs_1' } } }, { type: 'reasoning-delta', id: 'r', delta: 'hm' },
    { type: 'error', error: new Error('connection lost') }, finish('error')]]
  await send('go', [])
  await done()
  await send('again', [])
  await done()
  expect(JSON.stringify(prompts.at(-1))).not.toContain('rs_1')
})

test('a thought that ended is sent again', async () => {
  turns = [[{ type: 'reasoning-start', id: 'r' }, { type: 'reasoning-delta', id: 'r', delta: 'hm' }, { type: 'reasoning-end', id: 'r' }, ...say('ok')]]
  await send('go', [])
  await done()
  await send('again', [])
  await done()
  expect(JSON.stringify(prompts.at(-1))).toContain('"hm"')
})
