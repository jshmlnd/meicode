export interface Snippet {
  prefix: string
  body: string
  description: string
}

const MAX = 5000

const lines = (v: unknown): string | null =>
  typeof v === 'string' ? v : Array.isArray(v) && v.every((line) => typeof line === 'string') ? v.join('\n') : null

export function readSnippets(json: unknown): Snippet[] {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return []
  return Object.entries(json as Record<string, unknown>)
    .slice(0, MAX)
    .flatMap(([name, entry]) => {
      const { prefix, body, description } = (entry ?? {}) as Record<string, unknown>
      const text = lines(body)
      const prefixes = (Array.isArray(prefix) ? prefix : [prefix]).filter((p): p is string => typeof p === 'string' && p !== '')
      return text === null ? [] : prefixes.map((p) => ({ prefix: p, body: text, description: lines(description) ?? name }))
    })
    .slice(0, MAX)
}

/** How many characters of the prefix stand before the cursor; a prefix may have more than letters. */
export function typedOf(prefix: string, before: string): number {
  const [wanted, text] = [prefix.toLowerCase(), before.toLowerCase()]
  for (let n = Math.min(wanted.length, text.length); n > 0; n--) if (text.endsWith(wanted.slice(0, n))) return n
  return 0
}
