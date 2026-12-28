import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { Skill } from '../shared/api'
import { gitOf, handle } from './ipc'
import { repoOf, store } from './notes'
import { agentPath, toRel } from './paths'
import { home, install, logo, look, originOf, remove, search } from './skillStore'
import type { WindowContext } from './windows'

export const MAX_SIZE = 200_000
export const MAX_FILES = 200
const PACKS = ['ponytail', 'superpowers']
const ALWAYS_ON = ['ponytail:ponytail', 'superpowers:using-superpowers']

export const onByDefault = (source: Skill['source'], name: string): boolean => source === 'bundled' && ALWAYS_ON.includes(name)

function value(lines: string[], key: string): string | null {
  const at = lines.findIndex((l) => l.startsWith(`${key}:`))
  if (at < 0) return null
  const text = lines[at]!.slice(key.length + 1).trim()
  if (/^[>|][+-]?$/.test(text)) {
    const end = lines.findIndex((l, i) => i > at && /^\S/.test(l))
    const block = lines.slice(at + 1, end < 0 ? undefined : end).map((l) => l.trim())
    return block.join(text.startsWith('>') ? ' ' : '\n').trim()
  }
  if (/^'.*'$/s.test(text)) return text.slice(1, -1).replaceAll("''", "'")
  if (/^".*"$/s.test(text)) return text.slice(1, -1).replace(/\\(.)/g, '$1')
  return text
}

/** Null if the text is no skill. Reads the few forms of YAML skills use. */
export function frontmatter(text: string): { name: string; description: string } | null {
  const head = /^---\n(.*?)\n---(\n|$)/s.exec(text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n'))
  if (!head) return null
  const lines = head[1]!.split('\n')
  const [name, description] = [value(lines, 'name'), value(lines, 'description')]
  return name && description ? { name, description } : null
}

/** About. Every provider counts in its own way. */
export const tokensOf = (text: string): number => Math.round(text.length / 4)

interface Found { name: string; description: string; dir: string; tokens: number }

/** Skills are named by their folder: it is unique, and it is what packs refer to. */
export function findSkills(dir: string, pack?: string): Found[] {
  const found: Found[] = []
  for (const name of folders(dir)) {
    try {
      const file = join(dir, name, 'SKILL.md')
      if (statSync(file).size > MAX_SIZE) continue
      const text = readFileSync(file, 'utf8')
      const head = frontmatter(text)
      if (head) found.push({ name: pack ? `${pack}:${name}` : name, description: head.description, dir: join(dir, name), tokens: tokensOf(text) })
    } catch {
      // Not a skill.
    }
  }
  return found
}

function folders(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  } catch {
    return []
  }
}

export function skillFile(dir: string, path: string): string {
  const abs = agentPath(dir, path)
  if (statSync(abs).size > MAX_SIZE) throw new Error(`${path} is too large.`)
  return readFileSync(abs, 'utf8')
}

type Located = Skill & { dir: string; key: string }

async function all(ctx: WindowContext): Promise<Located[]> {
  // Scripts of the packs cannot run from inside the packaged archive.
  const bundled = join(app.getAppPath().replace(/app\.asar$/, 'app.asar.unpacked'), 'resources', 'skills')
  const repo = ctx.root ? await repoOf(ctx) : null
  const located = (found: Found[], source: Skill['source']): Located[] =>
    found.map((s) => {
      const key = source === 'repo' ? `repo:${repo}:${s.name}` : `${source}:${s.name}`
      const byDefault = onByDefault(source, s.name)
      return { ...s, source, key, byDefault, alwaysOn: store().alwaysOn(key) ?? byDefault, from: source === 'user' ? originOf(s.dir) : null }
    })
  const skills = PACKS.flatMap((pack) => located(findSkills(join(bundled, pack, 'skills'), pack), 'bundled'))
  skills.push(...located(findSkills(home()), 'user'))
  if (ctx.root) {
    const { root } = await gitOf(ctx).identity()
    for (const s of located(findSkills(join(root, '.meicode', 'skills')), 'repo')) {
      if (!skills.some((other) => other.name === s.name) && inside(root, s.dir)) skills.push(s)
    }
  }
  return skills
}

/** A repo must not hand the agent a folder from elsewhere through a link. */
function inside(root: string, dir: string): boolean {
  try {
    agentPath(root, toRel(root, dir))
    return true
  } catch {
    return false
  }
}

async function named(ctx: WindowContext, name: string): Promise<Located> {
  const skill = (await all(ctx)).find((s) => s.name === name)
  if (!skill) throw new Error(`There is no skill named ${name}.`)
  return skill
}

export function registerSkillsIpc(): void {
  handle('skills:list', async (ctx): Promise<Skill[]> =>
    (await all(ctx)).map(({ dir: _dir, key: _key, ...skill }) => skill)
  )
  // One at a time: the next one goes by what the last one left.
  let queue: Promise<unknown> = Promise.resolve()
  const change = (run: () => Promise<void>): Promise<void> => {
    const result = queue.then(run)
    queue = result.catch(() => {})
    return result
  }
  handle('skills:setAlwaysOn', (ctx, name: string, on: boolean) => change(async () => store().setAlwaysOn((await named(ctx, name)).key, on)))
  handle('skills:reset', (ctx) =>
    change(async () => {
      for (const s of await all(ctx)) if (s.alwaysOn !== s.byDefault) store().setAlwaysOn(s.key, s.byDefault)
    })
  )
  handle('skills:search', (_ctx, query: string) => search(query))
  handle('skills:look', (_ctx, id: string) => look(id))
  handle('skills:install', (_ctx, id: string, hash: string) => change(() => install(id, hash)))
  handle('skills:remove', (_ctx, name: string) =>
    change(async () => {
      await remove(name)
      // Another one of that name must not start in every message.
      store().setAlwaysOn(`user:${name}`, false)
    })
  )
  handle('skills:logo', (_ctx, owner: string) => logo(owner))
  handle('skills:load', async (ctx, name: string) => {
    const { dir } = await named(ctx, name)
    const files = readdirSync(dir, { withFileTypes: true, recursive: true })
      .filter((e) => e.isFile())
      .map((e) => toRel(dir, join(e.parentPath, e.name)))
      .filter((path) => path !== 'SKILL.md')
    return { text: skillFile(dir, 'SKILL.md'), dir, files: files.slice(0, MAX_FILES) }
  })
  handle('skills:file', async (ctx, name: string, path: string) => skillFile((await named(ctx, name)).dir, path))
}
