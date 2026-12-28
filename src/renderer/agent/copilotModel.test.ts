import { stepCountIs, streamText, tool } from 'ai'
import { expect, test } from 'vitest'
import { z } from 'zod'
import type { Converse, Question, Talk } from './copilot'
import { copilotModel, turnsOf } from './copilotModel'

/** Copilot as a script: what it does with one question. */
function copilot(script: (talk: Talk, stopped: Promise<void>) => Promise<void>) {
  const asked: Question[] = []
  const converse: Converse = (question, talk) => {
    asked.push(question)
    let cancel = () => {}
    const stopped = new Promise<void>((resolve) => (cancel = resolve))
    return { done: script(talk, stopped), cancel }
  }
  return { asked, converse }
}
const say = (talk: Talk, reply: string) => talk.progress({ kind: 'report', editAgentRounds: [{ reply }] })
const call = (talk: Talk, toolCallId: string, name: string, input: unknown) =>
  talk.tool({ toolCallId, name: `meicode_${name}`, input, conversationId: 'c' })

const read = tool({
  description: 'Read a file.',
  inputSchema: z.object({ path: z.string(), lines: z.array(z.number()).optional() }),
  execute: async ({ path }) => {
    if (path === 'none') throw new Error('No such file.')
    return `text of ${path}`
  }
})

test('Copilot runs our tools one step after another, also when it wants two at once', async () => {
  const replies: unknown[] = []
  const { asked, converse } = copilot(async (talk) => {
    say(talk, 'Let me ')
    say(talk, 'look.')
    replies.push(await call(talk, '1', 'read', { path: 'a' }))
    replies.push(...(await Promise.all([call(talk, '2', 'read', { path: 'b' }), call(talk, '3', 'read', { path: 'none' })])))
    talk.progress({ kind: 'report', reply: 'Done.', contextSize: { totalUsedTokens: 70 }, tokenUsage: { completionTokens: 5 } })
  })
  const result = streamText({
    model: copilotModel('auto', converse), system: 'Be good.', prompt: 'Look at it.', tools: { read }, stopWhen: stepCountIs(9)
  })
  const steps = await result.steps
  expect(steps.map((s) => [s.text, s.toolCalls.map((c) => c.toolCallId).join()])).toEqual([['Let me look.', '1'], ['', '2'], ['', '3'], ['Done.', '']])
  expect(replies).toEqual([
    { text: 'text of a', failed: false }, { text: 'text of b', failed: false }, { text: 'No such file.', failed: true }
  ])
  expect((await result.usage).inputTokens).toBe(70)
  expect(asked.length).toBe(1)
  expect(asked[0]!.tools).toEqual([{
    name: 'meicode_read',
    description: 'Read a file.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'path' }, lines: { type: 'array', items: { type: 'number' }, description: 'lines' } },
      required: ['path']
    }
  }])
  expect(asked[0]!.turns).toEqual([{ request: expect.stringMatching(/^Be good\.\s+Look at it\..*meicode_/s) }])
})

test('what goes wrong is told, and a stop reaches Copilot', async () => {
  const errors: unknown[] = []
  const broken = copilot(async (talk) => talk.progress({ kind: 'end', error: { message: 'No quota left.' } }))
  await streamText({ model: copilotModel('auto', broken.converse), prompt: 'x', onError: (e) => void errors.push(e.error) }).consumeStream()
  expect(errors).toEqual([new Error('No quota left.')])

  const stop = new AbortController()
  let reply: unknown
  let cancelled = false
  const hanging = copilot(async (talk, stopped) => {
    void stopped.then(() => (cancelled = true))
    reply = await call(talk, '1', 'wait', {})
  })
  const wait = tool({ inputSchema: z.object({}), execute: () => new Promise<string>((_, reject) => {
    stop.signal.addEventListener('abort', () => reject(new Error('Stopped.')))
    setTimeout(() => stop.abort(), 5)
  }) })
  await streamText({ model: copilotModel('auto', hanging.converse), prompt: 'x', tools: { wait }, abortSignal: stop.signal }).consumeStream()
  expect([reply, cancelled]).toEqual([{ text: 'Stopped.', failed: true }, true])
})

test('the chat before goes along, without its tool calls', () => {
  const image = { type: 'file' as const, mediaType: 'image/png', data: 'AAAA' }
  expect(turnsOf([
    { role: 'system', content: 'S' },
    { role: 'user', content: [{ type: 'text', text: 'one' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'looking' }, { type: 'tool-call', toolCallId: '1', toolName: 'read', input: {} }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: '1', toolName: 'read', output: { type: 'text', value: 'x' } }] },
    { role: 'assistant', content: [{ type: 'text', text: 'found' }] },
    { role: 'user', content: [{ type: 'text', text: 'two' }, image] }
  ])).toEqual([
    { request: 'S\n\n\none', response: 'looking\nfound' },
    { request: [{ type: 'text', text: 'two' }, { type: 'image_url', imageUrl: { url: 'data:image/png;base64,AAAA' } }] }
  ])
  expect(() => turnsOf([{ role: 'user', content: [{ type: 'file', mediaType: 'application/pdf', data: 'AAAA' }] }])).toThrow('only read text and images')
})
