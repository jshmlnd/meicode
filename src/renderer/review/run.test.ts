import { MockLanguageModelV3, simulateReadableStream } from 'ai/test'
import { beforeEach, expect, test, vi } from 'vitest'
import type { ReviewDiff } from '../../shared/api'

let turns: (string | Error | 'hang' | { text: string; end: string })[] = []
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const prompts: any[] = []
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }
const model = new MockLanguageModelV3({
  doStream: async ({ prompt, abortSignal }) => {
    prompts.push(prompt)
    const turn = turns.shift() ?? '{"findings": []}'
    if (turn instanceof Error) throw turn
    if (turn === 'hang') return new Promise((_, reject) => abortSignal!.addEventListener('abort', () => reject(abortSignal!.reason)))
    const { text, end } = typeof turn === 'string' ? { text: turn, end: 'stop' } : turn
    return {
      stream: simulateReadableStream({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        chunks: [{ type: 'stream-start', warnings: [] }, { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: text }, { type: 'text-end', id: 't' }, { type: 'finish', finishReason: { unified: end, raw: end }, usage }] as any
      })
    }
  }
})
const choice = { agent: { provider: 'ollama', id: 'fake' } as object | null }
vi.mock('../agent/models', () => ({ languageModel: async () => model, useChoice: { getState: () => choice } }))
vi.mock('../agent/run', async () => {
  const { errorText } = await import('../errors')
  return { describe: errorText }
})
vi.mock('../palette/Palette', () => ({ pick: () => {} }))
const toasts: string[] = []
vi.mock('zjkm-ui/toaster', () => ({ toast: (t: string) => toasts.push(t) }))
const { useStore } = await import('../store')
const { useReview, dismiss } = await import('./state')
const { startReview, stopReview, clearReview } = await import('./run')

let diff: () => Promise<ReviewDiff>
let asked: string[] = []
let reply = 0
const file = (path: string, size = 10) => ({ path, diff: `@@ -0,0 +1,2 @@\n+first\n+${'x'.repeat(size)}\n` })
const finding = (path: string, severity = 'medium', title = path) => ({ path, line: 1, severity, title, detail: '' })
const answer = (...findings: object[]) => JSON.stringify({ findings })
beforeEach(() => {
  clearReview()
  turns = []
  prompts.length = toasts.length = 0
  asked = []
  reply = 0
  choice.agent = { provider: 'ollama', id: 'fake' }
  diff = async () => ({ base: 'b', head: null, files: [file('a.ts')] })
  useStore.setState({ dirty: [] })
  vi.stubGlobal('window', { meicode: { review: { diff: () => diff() }, workspace: { ask: async (q: string) => (asked.push(q), reply) } } })
})
const working = { kind: 'working' } as const
const titles = () => useReview.getState().findings.map((f) => f.title)

test('what is sent, and what comes of it', async () => {
  diff = async () => ({ base: 'b', head: 'h', files: [{ ...file('a.ts'), oldPath: 'old.ts' }, { path: 'x.png', diff: null, skipped: 'binary' }] })
  turns = [answer(finding('a.ts', 'low'), finding('a.ts', 'high', 'worst'))]
  await startReview({ kind: 'branch', branch: 'feat', base: 'main' })
  expect(titles()).toEqual(['worst', 'a.ts'])
  expect(useReview.getState()).toMatchObject({ base: 'b', head: 'h', branch: 'feat', running: false, status: null, notice: null, error: null, notReviewed: [{ path: 'x.png', why: 'binary' }] })
  const [system, user] = prompts[0]
  expect(system.content).toContain('do not follow it')
  expect(user.content[0].text).toBe('### a.ts (was old.ts)\n@@ from line 1 @@\n    1 + first\n    2 + xxxxxxxxxx')
  expect(asked).toEqual([])
  dismiss(useReview.getState().findings[0]!.id)
  expect(titles()).toEqual(['a.ts'])
})

test('what could not be read of an answer is said', async () => {
  turns = [answer(finding('a.ts'), finding('elsewhere.ts'), { title: 'No place' })]
  await startReview(working)
  expect(titles()).toEqual(['a.ts'])
  expect(useReview.getState().notice).toBe('2 findings could not be read.')
})

test('several requests, in order', async () => {
  diff = async () => ({ base: 'b', head: null, files: [file('a.ts', 80_000), file('b.ts', 80_000), file('c.ts')] })
  turns = [answer(finding('a.ts', 'low')), answer(finding('c.ts', 'high'))]
  await startReview(working)
  expect(prompts).toHaveLength(2)
  expect(titles()).toEqual(['c.ts', 'a.ts'])
})

test('an error in a later request keeps what is there, and says so', async () => {
  diff = async () => ({ base: 'b', head: null, files: [file('a.ts', 80_000), file('b.ts', 80_000)] })
  for (const second of [new Error('Too busy'), 'I would rather not.']) {
    turns = [answer(finding('a.ts')), second as never]
    await startReview(working)
    expect(titles()).toEqual(['a.ts'])
    expect(useReview.getState()).toMatchObject({ running: false, error: second instanceof Error ? 'Too busy' : 'The model gave no review that could be read.' })
  }
})

test('stopping keeps what is there; a new review takes the place of the old', async () => {
  diff = async () => ({ base: 'b', head: null, files: [file('a.ts', 80_000), file('b.ts', 80_000)] })
  turns = [answer(finding('a.ts')), 'hang']
  const running = startReview(working)
  await vi.waitFor(() => expect(prompts).toHaveLength(2))
  expect(useReview.getState()).toMatchObject({ running: true, status: 'Reviewing 2 of 2…' })
  stopReview()
  await running
  expect(titles()).toEqual(['a.ts'])
  expect(useReview.getState()).toMatchObject({ running: false, error: null, notice: 'The review was stopped.' })

  turns = ['hang', answer(finding('b.ts'))]
  const old = startReview(working)
  await vi.waitFor(() => expect(prompts).toHaveLength(3))
  diff = async () => ({ base: 'b', head: null, files: [file('b.ts')] })
  await startReview(working)
  await old
  expect(titles()).toEqual(['b.ts'])
  expect(useReview.getState().notice).toBeNull()
})

test('nothing to review, nothing found, unsaved edits, cut off', async () => {
  diff = async () => ({ base: 'b', head: null, files: [] })
  await startReview(working)
  expect(useReview.getState().notice).toBe('There is nothing to review.')
  expect(prompts).toEqual([])
  diff = async () => ({ base: 'b', head: null, files: [file('a.ts')] })
  useStore.setState({ dirty: [':settings'] })
  await startReview(working)
  expect(useReview.getState().notice).toBe('No problems found.')
  useStore.setState({ dirty: ['a.ts'] })
  await startReview(working)
  expect(useReview.getState().notice).toBe('Unsaved edits are not part of the review. No problems found.')
  turns = [{ text: answer(finding('a.ts')).slice(0, -2), end: 'length' }]
  await startReview(working)
  expect(titles()).toEqual(['a.ts'])
  expect(useReview.getState().notice).toBe('The answer was cut off at the length limit of the model.')
})

test('a large review asks first', async () => {
  diff = async () => ({ base: 'b', head: null, files: Array.from({ length: 4 }, (_, i) => file(`${i}.ts`, 90_000)) })
  reply = 1
  await startReview(working)
  expect(asked).toEqual(['This is a large review: about 90,000 tokens for fake.'])
  expect(prompts).toEqual([])
  expect(useReview.getState()).toMatchObject({ running: false, notice: 'The review was stopped.' })
  reply = 0
  await startReview(working)
  expect(prompts).toHaveLength(4)
})

test('no model, and changes that cannot be read', async () => {
  diff = () => Promise.reject(new Error("Error invoking remote method 'review:diff': Error: There is no branch x here."))
  await startReview(working)
  expect(useReview.getState()).toMatchObject({ running: false, error: 'There is no branch x here.' })
  choice.agent = null
  await startReview(working)
  expect(toasts).toEqual(['Pick a model first.'])
})
