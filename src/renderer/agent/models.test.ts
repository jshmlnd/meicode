import { expect, test } from 'vitest'
import { parseModels } from './models'

const ids = (provider: Parameters<typeof parseModels>[0], json: unknown) => parseModels(provider, json).map((m) => m.id)

test('Anthropic', () => {
  const json = { data: [{ id: 'claude-a', max_input_tokens: 200000 }, { id: 'claude-b' }] }
  expect(parseModels('anthropic', json)).toEqual([
    { provider: 'anthropic', id: 'claude-a', context: 200000 }, { provider: 'anthropic', id: 'claude-b' }
  ])
})

test('OpenAI lists only models that chat', () => {
  const data = [
    'gpt-5', 'o4-mini', 'chatgpt-4o-latest', 'gpt-5-codex', 'codex-mini-latest', 'gpt-4o-audio-preview', 'gpt-realtime', 'gpt-image-1',
    'gpt-4o-mini-tts', 'gpt-4o-transcribe', 'gpt-4o-search-preview', 'text-embedding-3-small', 'whisper-1', 'omni-moderation', 'dall-e-3'
  ].map((id) => ({ id }))
  expect(ids('openai', { data })).toEqual(['gpt-5', 'o4-mini', 'chatgpt-4o-latest', 'gpt-5-codex', 'codex-mini-latest'])
})

test('Google', () => {
  const json = {
    models: [
      { name: 'models/gemini-x', inputTokenLimit: 1048576, supportedGenerationMethods: ['generateContent', 'countTokens'] },
      { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] }
    ]
  }
  expect(parseModels('google', json)).toEqual([{ provider: 'google', id: 'gemini-x', context: 1048576 }])
})

test('OpenRouter and Ollama', () => {
  expect(parseModels('openrouter', { data: [{ id: 'a/b', context_length: 32000 }] })).toEqual([
    { provider: 'openrouter', id: 'a/b', context: 32000 }
  ])
  expect(parseModels('ollama', { object: 'list', data: [{ id: 'qwen3:8b' }] })).toEqual([{ provider: 'ollama', id: 'qwen3:8b' }])
})

test.each([null, 5, 'x', [], {}, { data: 5 }, { data: [null, 5, {}, { id: 5 }] }, { models: [{ name: 5 }, null] }])('%j lists nothing', (json) => {
  for (const p of ['anthropic', 'openai', 'google', 'openrouter', 'ollama'] as const) expect(parseModels(p, json)).toEqual([])
})
