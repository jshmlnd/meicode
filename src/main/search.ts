import { join } from 'node:path'
import { rgPath } from '@vscode/ripgrep'
import type { SearchMatch } from '../shared/api'
import { toRel } from './paths'
import { execHost } from './spawn'

// Programs cannot run from inside the packaged archive.
const rg = rgPath.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked')

const SCOPE = ['--hidden', '--glob', '!.git', '--path-separator', '/']
export const MAX_MATCHES = 2000
const PREVIEW = 250

export async function listFiles(root: string): Promise<string[]> {
  const { stdout } = await execHost(rg, ['--files', ...SCOPE], { cwd: root })
  return stdout.split(/\r?\n/).filter(Boolean)
}

interface RgMatch {
  type: string
  data: { path: { text?: string }; lines: { text?: string }; line_number: number; submatches: { start: number }[] }
}

export async function searchText(
  root: string,
  query: string,
  opts: { regex: boolean; caseSensitive: boolean }
): Promise<SearchMatch[]> {
  const flags = ['--json', '--max-count', String(MAX_MATCHES), opts.caseSensitive ? '-s' : '-i']
  if (!opts.regex) flags.push('-F')
  // The explicit '.' stops ripgrep from searching its stdin instead.
  const { code, stdout, stderr } = await execHost(rg, [...flags, ...SCOPE, '-e', query, '.'], {
    cwd: root,
    // A search for one common letter could print gigabytes; this is far more than the matches shown.
    maxBuffer: 32 * 1024 * 1024
  })
  const found: SearchMatch[] = []
  for (const line of stdout.split('\n')) {
    if (found.length >= MAX_MATCHES) break
    if (!line.startsWith('{"type":"match"') || !line.endsWith('}')) continue
    const { data } = JSON.parse(line) as RgMatch
    // Non-UTF-8 text arrives as bytes; meicode cannot open those files anyway.
    if (data.path.text === undefined || data.lines.text === undefined) continue
    const text = data.lines.text.replace(/\r?\n$/, '')
    const bytes = Buffer.from(text)
    // Counted on from the previous match: from the line's start it would be quadratic on a minified file.
    let at = 0
    let before = 0
    for (const { start } of data.submatches) {
      if (found.length >= MAX_MATCHES) break
      before += bytes.subarray(at, start).toString().length
      at = start
      const from = text.length > PREVIEW ? Math.max(0, before - 60) : 0
      found.push({
        path: toRel(root, join(root, data.path.text)),
        line: data.line_number,
        column: before + 1,
        preview: text.slice(from, from + PREVIEW)
      })
    }
  }
  if (code > 1 && found.length === 0) throw new Error(stderr.trim())
  return found.slice(0, MAX_MATCHES).sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column)
}
