// @vitest-environment jsdom
import { streamText } from 'ai'
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test'
import { beforeEach, expect, test } from 'vitest'
import { counted, countTokens, onTokens, parseTokens, savedTokens, summary } from './tokens'

const today = new Date(2026, 11, 28, 23, 30)
beforeEach(() => localStorage.clear())

test('tokens add up by day and model, and old days go', () => {
  countTokens('old', 5, 5, new Date(2026, 10, 28))
  countTokens('a', 100, 10, new Date(2026, 11, 27))
  countTokens('a', 100, undefined, today)
  countTokens('a', 50, 5, today)
  countTokens('b', 400, 40, today)
  countTokens('none', undefined, undefined, today)
  const tokens = parseTokens(savedTokens())
  expect(tokens).toEqual({ '2026-12-27': { a: [100, 10] }, '2026-12-28': { a: [150, 5], b: [400, 40] } })
  const { rows, models, total } = summary(tokens, 7, today)
  expect(rows.map((r) => r.day)).toEqual(['Dec 22', 'Dec 23', 'Dec 24', 'Dec 25', 'Dec 26', 'Dec 27', 'Dec 28'])
  expect(rows.slice(-2)).toEqual([{ day: 'Dec 27', input: 100, output: 10 }, { day: 'Dec 28', input: 550, output: 45 }])
  expect(models).toEqual([{ model: 'b', tokens: 440 }, { model: 'a', tokens: 265 }])
  expect(total).toBe(705)
})

test('broken numbers start over', () => {
  localStorage.setItem('meicode.tokens', '{')
  countTokens('a', 1, 1, today)
  expect(parseTokens(savedTokens())).toEqual({ '2026-12-28': { a: [1, 1] } })
})

test('a model counts what it streamed, and tells', async () => {
  const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } }
  const model = new MockLanguageModelV3({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'Hi' }, { type: 'text-end', id: 't' }, { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage }]
      })
    })
  })
  let told = 0
  const off = onTokens(() => told++)
  expect(await streamText({ model: await counted(model, 'Fake'), prompt: 'Hi' }).text).toBe('Hi')
  off()
  expect(Object.values(parseTokens(savedTokens()))).toEqual([{ Fake: [10, 5] }])
  expect(told).toBe(1)
})
