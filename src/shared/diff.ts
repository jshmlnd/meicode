export interface ReviewFile {
  path: string
  oldPath?: string
  diff: string | null
  /** Why it is not reviewed. */
  skipped?: string
}

const MAX_DIFF = 200_000
const MAX_BATCH = 100_000
const GENERATED = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|go\.sum|[^/]*\.lock|[^/]*\.min\.(js|css)|[^/]*\.map)$/i

/** The changed parts with the new file's line numbers, and the text of each of those lines. */
export function numbered(diff: string): { text: string; lines: Map<number, string> } {
  const shown: string[] = []
  const lines = new Map<number, string>()
  let at = 0
  for (const raw of diff.split('\n')) {
    const head = /^@@ -\S+ \+(\d+)\S* @@(.*)/.exec(raw)
    if (head) {
      at = Number(head[1])
      shown.push(`@@ from line ${at} @@${head[2]!.trimEnd()}`)
    } else if (shown.length > 0 && /^[ +-]/.test(raw)) {
      const line = raw.slice(1).replace(/\r$/, '')
      if (raw[0] === '-') {
        shown.push(`      - ${line}`)
      } else {
        shown.push(`${String(at).padStart(5)} ${raw[0]} ${line}`)
        lines.set(at++, line)
      }
    }
  }
  return { text: shown.join('\n'), lines }
}

export function skipReason(path: string, diff: string): string | null {
  const head = diff.slice(0, diff.search(/^@@ /m) < 0 ? undefined : diff.search(/^@@ /m))
  if (/^(Binary files .* differ|GIT binary patch)$/m.test(head)) return 'binary'
  if (GENERATED.test(path)) return 'generated'
  if (diff.length > MAX_DIFF) return 'too large'
  return /^@@ /m.test(diff) ? null : 'no changed text'
}

/** One request each. */
export function batches(files: ReviewFile[], max = MAX_BATCH): ReviewFile[][] {
  const all: ReviewFile[][] = []
  let room = 0
  for (const file of files) {
    const size = file.diff?.length ?? 0
    if (all.length === 0 || size > room) {
      all.push([])
      room = max
    }
    all.at(-1)!.push(file)
    room -= size
  }
  return all
}
