import type { LanguageModel } from 'ai'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { baseUrl, type ProviderId } from '../../shared/ai'
import { errorText } from '../errors'
import { useStore } from '../store'
import { proxyFetch } from './fetch'

export interface ModelRef {
  provider: ProviderId
  id: string
  /** What the picker shows, if the id says little. */
  name?: string
  /** How many tokens fit, if the provider says. */
  context?: number
}

interface Choice {
  agent: ModelRef | null
  completions: ModelRef | null
  completionsOn: boolean
  /** Signed in to GitHub Copilot. Until then its program is not started. */
  copilot: boolean
  /** The prompts with a star. */
  stars: string[]
}

/** The owner's choices, remembered on this computer. */
export const useChoice = create<Choice>()(
  persist((): Choice => ({ agent: null, completions: null, completionsOn: false, copilot: false, stars: [] }), { name: 'meicode.ai' })
)

const base = (provider: ProviderId) => baseUrl(provider, useStore.getState().settings?.['ai.ollama.url'] ?? 'http://localhost:11434')

const OPENAI_CHAT = /^(gpt-|o\d|chatgpt-|codex)/
const OPENAI_OTHER = /audio|realtime|image|tts|transcribe|search|embedding/

export function parseModels(provider: ProviderId, json: unknown): ModelRef[] {
  const list: unknown = (json as { data?: unknown; models?: unknown } | null)?.[provider === 'google' ? 'models' : 'data']
  if (!Array.isArray(list)) return []
  return list.flatMap((entry): ModelRef[] => {
    const m = (entry ?? {}) as Record<string, unknown>
    const id = provider === 'google' ? m['name'] : m['id']
    if (typeof id !== 'string') return []
    if (provider === 'openai' && (!OPENAI_CHAT.test(id) || OPENAI_OTHER.test(id))) return []
    const methods = m['supportedGenerationMethods']
    if (provider === 'google' && !(Array.isArray(methods) && methods.includes('generateContent'))) return []
    const context = m['max_input_tokens'] ?? m['inputTokenLimit'] ?? m['context_length']
    return [{ provider, id: id.replace(/^models\//, ''), ...(typeof context === 'number' && { context }) }]
  })
}

const LIST: Partial<Record<ProviderId, string>> = { anthropic: '?limit=1000', google: '?pageSize=1000' }

async function modelsOf(provider: ProviderId): Promise<ModelRef[]> {
  const response = await proxyFetch(provider)(`${base(provider)}/models${LIST[provider] ?? ''}`, {
    headers: provider === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : undefined,
    signal: AbortSignal.timeout(20_000)
  })
  if (!response.ok) throw new Error(`The list of models could not be read (${response.status}). ${(await response.text()).slice(0, 300)}`)
  return parseModels(provider, await response.json())
}

async function ofCopilot(use: Use): Promise<ModelRef[]> {
  const { copilotModels } = await import('./copilot')
  const models = await copilotModels()
  // Which model completes is up to Copilot.
  if (use === 'completions') return [{ provider: 'copilot', id: 'completions', name: 'Copilot' }]
  return models.map(({ id, name }) => ({ provider: 'copilot', id, name: `Copilot ${name}` }))
}

export type Use = 'agent' | 'completions'
/** Of every provider that can be used. */
export async function listModels(use: Use): Promise<{ provider: ProviderId; models: ModelRef[]; error?: string }[]> {
  const ready = (await window.meicode.ai.providers()).filter((p) => p.ready && (p.id !== 'copilot' || useChoice.getState().copilot))
  return Promise.all(
    ready.map(async ({ id }) => {
      try {
        return { provider: id, models: await (id === 'copilot' ? ofCopilot(use) : modelsOf(id)) }
      } catch (e) {
        return { provider: id, models: [], error: errorText(e) }
      }
    })
  )
}

/** The main process puts the real key in. */
const apiKey = 'held-by-the-main-process'

/** Everything that asks a model gets it here, so here is where tokens are counted. */
export async function languageModel(ref: ModelRef): Promise<Exclude<LanguageModel, string>> {
  const { counted, countTokens } = await import('./tokens')
  const name = ref.name ?? ref.id
  if (ref.provider !== 'copilot') return counted(await modelOf(ref), name)
  const [{ copilotModel }, { converse }] = await Promise.all([import('./copilotModel'), import('./copilot')])
  // It reports the tokens of a question once, not for each step.
  return copilotModel(ref.id, (question, talk) =>
    converse(question, {
      ...talk,
      progress(p) {
        countTokens(name, p.tokenUsage?.promptTokens, p.tokenUsage?.completionTokens)
        talk.progress(p)
      }
    })
  )
}

async function modelOf({ provider, id }: ModelRef) {
  const options = { apiKey, baseURL: base(provider), fetch: proxyFetch(provider) }
  switch (provider) {
    case 'anthropic':
      return (await import('@ai-sdk/anthropic')).createAnthropic(options)(id)
    case 'openai':
      return (await import('@ai-sdk/openai')).createOpenAI(options)(id)
    case 'google':
      return (await import('@ai-sdk/google')).createGoogleGenerativeAI(options)(id)
    default:
      return (await import('@ai-sdk/openai-compatible')).createOpenAICompatible({ ...options, name: provider, includeUsage: true })(id)
  }
}
