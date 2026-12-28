export type ProviderId = 'anthropic' | 'openai' | 'google' | 'openrouter' | 'ollama' | 'copilot'

export interface ProviderInfo {
  id: ProviderId
  name: string
  /** Empty for Ollama, whose address is a setting, and for Copilot, which has a program of its own. */
  base: string
  /** How the key is sent; without it the provider needs none. */
  keyHeader?: { name: string; prefix: string }
}

const bearer = { name: 'authorization', prefix: 'Bearer ' }

export const PROVIDERS: readonly ProviderInfo[] = [
  { id: 'anthropic', name: 'Anthropic', base: 'https://api.anthropic.com/v1', keyHeader: { name: 'x-api-key', prefix: '' } },
  { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', keyHeader: bearer },
  { id: 'google', name: 'Google', base: 'https://generativelanguage.googleapis.com/v1beta', keyHeader: { name: 'x-goog-api-key', prefix: '' } },
  { id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', keyHeader: bearer },
  { id: 'ollama', name: 'Ollama', base: '' },
  { id: 'copilot', name: 'GitHub Copilot', base: '' }
]

export function provider(id: string): ProviderInfo {
  const found = PROVIDERS.find((p) => p.id === id)
  if (!found) throw new Error('Unknown provider.')
  return found
}

export const baseUrl = (id: ProviderId, ollamaUrl: string): string =>
  id === 'ollama' ? `${ollamaUrl.replace(/\/+$/, '')}/v1` : provider(id).base

/** A key must only ever reach its own provider. */
export function targetUrl(base: string, url: string): URL {
  const own = new URL(base)
  const target = URL.canParse(url) ? new URL(url) : null
  const same = target && target.origin === own.origin && !target.username && !target.password
  if (!same || !target.pathname.startsWith(own.pathname + '/')) throw new Error('Not an address of this provider.')
  return target
}

const DROPPED = ['authorization', 'x-api-key', 'x-goog-api-key', 'cookie', 'host', 'user-agent']

export const safeHeaders = (headers: Record<string, string>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(headers)
      .map(([name, value]) => [name.toLowerCase(), value] as const)
      .filter(([name]) => !DROPPED.includes(name))
  )
