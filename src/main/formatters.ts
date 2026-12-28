import type { ChildProcess } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Inside } from '../shared/container'
import { toInside } from '../shared/container'
import { findInside } from './container'
import { handle, rootOf } from './ipc'
import { findProgram, isTrusted } from './lsp'
import { resolveInWorkspace } from './paths'
import { execProgram, killTree } from './spawn'

const LIMIT = 5000
const PRETTIER = /\.([cm]?[jt]s|[jt]sx|html?|css|jsonc?|md)$/i
const CONFIG = /^(\.prettierrc(\..+)?|prettier\.config\..+)$/

const INSTALL = { prettier: 'npm install -D prettier', ruff: 'pip install ruff' }

function configures(dir: string): boolean {
  try {
    if (readdirSync(dir).some((name) => CONFIG.test(name))) return true
    return 'prettier' in (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as object)
  } catch {
    return false
  }
}

/** Prettier only where the repo has or configures it: elsewhere the language server formats. */
export function formatterFor(root: string, path: string): 'prettier' | 'ruff' | null {
  if (/\.pyi?$/i.test(path)) return 'ruff'
  if (!PRETTIER.test(path)) return null
  if (existsSync(join(root, 'node_modules', 'prettier'))) return 'prettier'
  for (let dir = dirname(join(root, path)); ; dir = dirname(dir)) {
    if (configures(dir)) return 'prettier'
    if (dir === join(root) || dir === dirname(dir)) return null
  }
}

/** Null: no program is for this file here. */
export async function format(
  root: string,
  path: string,
  text: string,
  searched = process.env['PATH'] ?? '',
  ms = LIMIT,
  inside?: Inside
): Promise<{ text: string } | { missing: string } | null> {
  const abs = resolveInWorkspace(root, path)
  const name = formatterFor(root, path)
  if (!name) return null
  const program = inside ? await findInside(inside, [name]) : findProgram(root, [name], searched)
  if (!program) return { missing: INSTALL[name] }
  const file = inside ? (toInside(inside, abs) ?? abs) : abs
  const args = name === 'prettier' ? ['--stdin-filepath', file] : ['format', '--stdin-filename', file, '-']
  let child: ChildProcess | undefined
  let timer: NodeJS.Timeout | undefined
  // Not by its end: something it started may hold on to its output.
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      if (child) killTree(child)
      reject(new Error(`${name}: It took too long.`))
    }, ms)
  })
  const running = execProgram(program, args, root, { input: text, onStart: (c) => (child = c), inside })
  const result = await Promise.race([running, late]).finally(() => clearTimeout(timer))
  if (result.code !== 0) {
    // eslint-disable-next-line no-control-regex
    const said = (result.stderr || result.stdout).replace(/\x1b\[[0-9;]*m/g, '').trim()
    throw new Error(`${name}: ${said.slice(0, 500) || `It ended with code ${result.code}.`}`)
  }
  const formatted = result.stdout.replaceAll('\r\n', '\n')
  if (!formatted && text.trim()) throw new Error(`${name}: It gave back no text.`)
  return { text: formatted }
}

export function registerFormatIpc(): void {
  // Formatters load the repo's plugins and settings, so they need the same yes as language servers.
  handle('format:with', async (ctx, path: string, text: string, serverCan: boolean) => {
    if (!(await isTrusted(ctx))) return null
    // A server that formats comes before a program the repo did not choose.
    if (serverCan && formatterFor(rootOf(ctx), path) === 'ruff') return null
    return format(rootOf(ctx), path, text, undefined, undefined, ctx.container)
  })
}
