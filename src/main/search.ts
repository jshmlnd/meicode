import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { rgPath } from '@vscode/ripgrep'
import type { SearchMatch, SearchOptions } from '../shared/api'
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
  data: { path: { text?: string }; lines: { text?: string }; line_number: number; absolute_offset: number
    submatches: { start: number; end: number; match: { text?: string }; replacement?: { text?: string } }[] }
}

async function search(root: string, query: string, opts: SearchOptions, extra: string[] = []) {
  const flags = ['--json', '--max-count', String(MAX_MATCHES), opts.caseSensitive ? '-s' : '-i', ...extra]
  if (!opts.regex) flags.push('-F')
  // The explicit '.' stops ripgrep from searching its stdin instead.
  return execHost(rg, [...flags, ...SCOPE, '-e', query, '.'], {
    cwd: root,
    // A search for one common letter could print gigabytes; this is far more than the matches shown.
    maxBuffer: 32 * 1024 * 1024
  })
}

function* matchesIn(stdout: string) {
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{"type":"match"') || !line.endsWith('}')) continue
    const { data } = JSON.parse(line) as RgMatch
    // Non-UTF-8 text arrives as bytes; meicode cannot open those files anyway.
    if (data.path.text === undefined || data.lines.text === undefined) continue
    yield { ...data, path: data.path.text, lines: data.lines.text }
  }
}

export async function searchText(root: string, query: string, opts: SearchOptions): Promise<SearchMatch[]> {
  const { code, stdout, stderr } = await search(root, query, opts)
  const found: SearchMatch[] = []
  for (const data of matchesIn(stdout)) {
    if (found.length >= MAX_MATCHES) break
    const text = data.lines.replace(/\r?\n$/, '')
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
        path: toRel(root, join(root, data.path)),
        line: data.line_number,
        column: before + 1,
        preview: text.slice(from, from + PREVIEW)
      })
    }
  }
  if (code > 1 && found.length === 0) throw new Error(stderr.trim())
  return found.slice(0, MAX_MATCHES).sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column)
}

/** Replaces every match on disk. In a regex, $1 stands for its first group. */
export async function replaceText(
  root: string,
  query: string,
  replacement: string,
  opts: SearchOptions,
  /** Runs each write. */
  around: (abs: string, write: () => Promise<void>) => Promise<void> = (_, write) => write()
): Promise<{ changed: string[]; skipped: string[] }> {
  // ripgrep reads $1 in the replacement even when the search is plain text.
  const { code, stdout, stderr } = await search(root, query, opts, ['-r', opts.regex ? replacement : replacement.replaceAll('$', '$$$$')])
  if (code > 1) throw new Error(stderr.trim())
  // It was stopped at the limit, so matches are missing.
  if (code && stderr) throw new Error('There is too much text around the matches. Search for something narrower.')
  const files = new Map<string, { at: number; old: Buffer; next: Buffer }[]>()
  let count = 0
  for (const { path, absolute_offset, submatches } of matchesIn(stdout)) {
    const edits = files.get(path) ?? []
    files.set(path, edits)
    for (const { start, match, replacement: next } of submatches) {
      if (++count >= MAX_MATCHES) throw new Error(`There are more than ${MAX_MATCHES} matches. Search for something narrower.`)
      edits.push({ at: absolute_offset + start, old: Buffer.from(match.text ?? ''), next: Buffer.from(next?.text ?? '') })
    }
  }
  const changed: string[] = []
  const skipped: string[] = []
  for (const [path, edits] of files) {
    const abs = join(root, path)
    const bytes = await readFile(abs)
    // ripgrep does not count the byte order mark.
    const mark = bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? 3 : 0
    const parts: Buffer[] = []
    let from = 0
    const fits = edits.every(({ at, old, next }) => {
      parts.push(bytes.subarray(from, at + mark), next)
      from = at + mark + old.length
      return bytes.subarray(at + mark, from).equals(old)
    })
    // It changed since the search, or is in another encoding.
    if (!fits) {
      skipped.push(toRel(root, abs))
      continue
    }
    const all = Buffer.concat([...parts, bytes.subarray(from)])
    await around(abs, () => writeFile(abs, all))
    changed.push(toRel(root, abs))
  }
  return { changed, skipped }
}
