import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { FoundSkill, SkillPreview } from '../shared/api'
import { download } from './download'
import { agentPath, resolveInWorkspace } from './paths'
import { frontmatter, MAX_FILES, MAX_SIZE, tokensOf } from './skills'

// shortcut: the search of skills.sh's own command line, which it does not document. Move to /api/v1 once that takes more than Vercel's tokens.
const SITE = 'https://skills.sh/api/'
const AUDITS = 'https://add-skill.vercel.sh/audit'
const SCANNERS: Record<string, string> = { ath: 'Gen', socket: 'Socket', snyk: 'Snyk' }
const RISKS = ['safe', 'low', 'medium', 'high', 'critical']
const MAX_ANSWER = 8 * 1024 * 1024
const MAX_LOGO = 512 * 1024
/** Says inside an installed skill where it is from. */
const ORIGIN = '.meicode.json'

export const home = (): string => join(app.getPath('userData'), 'skills')

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** owner/repo/skill, the last safe as the name of a folder. Skills from elsewhere than GitHub have only two parts, and are left out. */
export function parseId(id: unknown): { id: string; source: string; name: string } | null {
  const [, source, name] = (typeof id === 'string' && /^([\w-][\w.-]*\/[\w-][\w.-]*)\/([a-z0-9][\w.-]{0,99})(?<!\.)$/i.exec(id)) || []
  return source && name && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? { id: `${source}/${name}`, source, name } : null
}

function checkId(id: unknown) {
  const parsed = parseId(id)
  if (!parsed) throw new Error('That is no skill.')
  return parsed
}

async function ask(url: string): Promise<Json> {
  const json: unknown = JSON.parse((await download(url, MAX_ANSWER)).toString('utf8'))
  if (!isObject(json)) throw new Error('skills.sh sent something unexpected.')
  return json
}

export async function search(query: string): Promise<FoundSkill[]> {
  const { skills } = await ask(`${SITE}search?${new URLSearchParams({ q: query, limit: '30' })}`)
  return (Array.isArray(skills) ? skills.filter(isObject) : []).flatMap((s) => {
    const parsed = parseId(s['id'])
    return parsed ? [{ ...parsed, installs: Number(s['installs']) || 0 }] : []
  })
}

/** Checks everything about the answer, because it becomes files, and text the AI follows. */
export function parseFiles(json: Json): { files: [path: string, text: string][]; text: string; description: string; hash: string } {
  const list = Array.isArray(json['files']) ? json['files'].filter(isObject) : []
  if (list.length > MAX_FILES) throw new Error('The skill has too many files.')
  const files = list.map(({ path, contents }): [string, string] => {
    if (typeof path !== 'string' || typeof contents !== 'string') throw new Error('The skill is damaged.')
    resolveInWorkspace(home(), path)
    return [path, contents]
  })
  files.sort(([a], [b]) => (a < b ? -1 : 1))
  const text = files.find(([path]) => path === 'SKILL.md')?.[1] ?? ''
  const head = Buffer.byteLength(text) <= MAX_SIZE ? frontmatter(text) : null
  if (!head) throw new Error('It is not a skill that Meicode can read.')
  return { files, text, description: head.description, hash: createHash('sha256').update(JSON.stringify(files)).digest('hex') }
}

const fetchSkill = async (id: string) => parseFiles(await ask(`${SITE}download/${id}`))

/** What the scanners say. They may know nothing of a skill, which is no reason not to show it. */
async function audits(source: string, name: string): Promise<SkillPreview['audits']> {
  try {
    const found = (await ask(`${AUDITS}?${new URLSearchParams({ source, skills: name })}`))[name]
    if (!isObject(found)) return []
    return Object.entries(SCANNERS).flatMap(([key, by]) => {
      const one = found[key]
      const risk = isObject(one) && String(one['risk']).toLowerCase()
      return risk && RISKS.includes(risk) ? [{ by, risk: risk as SkillPreview['audits'][number]['risk'] }] : []
    })
  } catch {
    return []
  }
}

export async function look(wanted: string): Promise<SkillPreview> {
  const { id, source, name } = checkId(wanted)
  const [{ files, text, description, hash }, checked] = await Promise.all([fetchSkill(id), audits(source, name)])
  return { id, source, name, description, text, tokens: tokensOf(text), files: files.map(([path]) => path).filter((path) => path !== 'SKILL.md'), audits: checked, hash }
}

/** Where an installed skill is from. Null for one that the user wrote. */
export function originOf(dir: string): string | null {
  try {
    return parseId((JSON.parse(readFileSync(join(dir, ORIGIN), 'utf8')) as Json)['id'])?.id ?? null
  } catch {
    return null
  }
}

/** `hash`: of what the user has seen. Anything else is not installed. */
export async function install(wanted: string, hash: string): Promise<void> {
  const { id, name } = checkId(wanted)
  const dir = join(home(), name)
  if (existsSync(dir) && originOf(dir) !== id) {
    throw new Error(`There already is a skill named ${name}${originOf(dir) ? `, from ${originOf(dir)}. Remove that one first.` : ' that you made.'}`)
  }
  const skill = await fetchSkill(id)
  if (skill.hash !== hash) throw new Error('The skill has changed since you opened it. Open it again to see what is new.')
  const fresh = join(app.getPath('userData'), `.new-skill-${randomUUID()}`)
  try {
    await mkdir(fresh, { recursive: true })
    for (const [path, text] of [...skill.files, [ORIGIN, JSON.stringify({ id })] as const]) {
      const abs = agentPath(fresh, path)
      await mkdir(dirname(abs), { recursive: true })
      await writeFile(abs, text)
    }
    await mkdir(home(), { recursive: true })
    await rm(dir, { recursive: true, force: true })
    await rename(fresh, dir)
  } finally {
    await rm(fresh, { recursive: true, force: true })
  }
}

/** Only what came from the store: nothing else could bring back a skill that the user wrote. */
export async function remove(name: string): Promise<void> {
  const dir = join(home(), name)
  if (parseId(`a/b/${name}`)?.name !== name || !originOf(dir)) throw new Error('Only skills from the store can be removed here.')
  await rm(dir, { recursive: true, force: true })
}

/** The picture of an owner on GitHub. The page itself may load nothing from the internet. */
export async function logo(owner: string): Promise<string | null> {
  if (!/^[\w-]+$/.test(owner)) return null
  const bytes = await download(`https://github.com/${owner}.png?size=64`, MAX_LOGO).catch(() => null)
  const type = bytes?.subarray(0, 4).toString('latin1') === '\x89PNG' ? 'png' : bytes?.subarray(0, 2).toString('hex') === 'ffd8' ? 'jpeg' : null
  return type && `data:image/${type};base64,${bytes!.toString('base64')}`
}
