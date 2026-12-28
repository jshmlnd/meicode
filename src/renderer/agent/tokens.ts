import type { LanguageModelV3, LanguageModelV3Usage } from '@ai-sdk/provider'

/** What went in and came out, by day and by model. */
export type Tokens = Record<string, Record<string, [input: number, output: number]>>

const KEY = 'meicode.tokens'
export const KEPT_DAYS = 30

const dayOf = (now: Date, before = 0) => {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - before)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

export const savedTokens = (): string => localStorage.getItem(KEY) ?? '{}'
export function parseTokens(saved: string): Tokens {
  try {
    return JSON.parse(saved) as Tokens
  } catch {
    return {}
  }
}

/** Read anew each time, because every window counts. */
export function countTokens(model: string, input = 0, output = 0, now = new Date()): void {
  if (input + output === 0) return
  const oldest = dayOf(now, KEPT_DAYS - 1)
  const tokens = Object.fromEntries(Object.entries(parseTokens(savedTokens())).filter(([day]) => day >= oldest))
  const today = (tokens[dayOf(now)] ??= {})
  const [i, o] = today[model] ?? [0, 0]
  today[model] = [i + input, o + output]
  localStorage.setItem(KEY, JSON.stringify(tokens))
  dispatchEvent(new Event(KEY))
}

export function onTokens(changed: () => void): () => void {
  // The first tells of this window, the second of the others.
  const events = [KEY, 'storage']
  for (const e of events) addEventListener(e, changed)
  return () => events.forEach((e) => removeEventListener(e, changed))
}

/** The last days, the oldest first, and the models with the most tokens first. */
export function summary(tokens: Tokens, days: number, now = new Date()) {
  const models: Record<string, number> = {}
  const rows = Array.from({ length: days }, (_, i) => {
    const date = dayOf(now, days - 1 - i)
    let [input, output] = [0, 0]
    for (const [model, [ins, outs]] of Object.entries(tokens[date] ?? {})) {
      input += ins
      output += outs
      models[model] = (models[model] ?? 0) + ins + outs
    }
    return { day: new Date(`${date}T00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), input, output }
  })
  return {
    rows,
    models: Object.entries(models).map(([model, sum]) => ({ model, tokens: sum })).sort((a, b) => b.tokens - a.tokens),
    total: Object.values(models).reduce((sum, n) => sum + n, 0)
  }
}

/** The same model, which counts every answer it finishes. The provider does not say what one that was stopped used. */
export async function counted(model: LanguageModelV3, name: string): Promise<LanguageModelV3> {
  const { wrapLanguageModel } = await import('ai')
  const count = ({ inputTokens, outputTokens }: LanguageModelV3Usage) => countTokens(name, inputTokens.total, outputTokens.total)
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v3',
      wrapGenerate: async ({ doGenerate }) => {
        const result = await doGenerate()
        count(result.usage)
        return result
      },
      wrapStream: async ({ doStream }) => {
        const { stream, ...rest } = await doStream()
        return {
          ...rest,
          stream: stream.pipeThrough(new TransformStream({
            transform(part, to) {
              if (part.type === 'finish') count(part.usage)
              to.enqueue(part)
            }
          }))
        }
      }
    }
  })
}
