import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'
import { tempFolder } from './testing'

const at = vi.hoisted(() => ({ home: '', answers: {} as Record<string, unknown> }))
vi.mock('electron', () => ({ app: { getPath: () => at.home, getAppPath: () => '.' }, ipcMain: { handle: () => {} } }))
vi.mock('./download', () => ({
  download: async (url: string) => {
    const found = Object.entries(at.answers).find(([part]) => url.includes(part))
    if (!found) throw new Error('404')
    return Buffer.from(JSON.stringify(found[1]))
  }
}))
const { install, look, originOf, parseFiles, parseId, remove, search } = await import('./skillStore')

const SKILL = '---\nname: pdf\ndescription: Reads PDFs.\n---\nDo it.'
const files = (...more: [string, string][]) => ({ files: [['SKILL.md', SKILL], ...more].map(([path, contents]) => ({ path, contents })) })

beforeEach(() => {
  at.home = tempFolder({})
  at.answers = {
    'download/a/b/pdf': files(['scripts/go.py', 'print(1)']),
    'download/c/d/pdf': files(),
    audit: { pdf: { snyk: { risk: 'high' }, socket: { risk: 'nonsense' }, ath: { risk: 'SAFE' } } }
  }
})

test.each(['a/b/c', 'a-1/b.c/d_e.f'])('%s is a skill', (id) => expect(parseId(id)?.id).toBe(id))
test.each(['a/b', 'a/b/..', 'a/b/.c', 'a/b/c.', 'a/b/c/d', '../b/c', 'a/../c', 'a/b/nul', 'a/b/con.x', 'a/b/c?d', 'a/b/c:d', 7, null])('%j is none', (id) => expect(parseId(id)).toBeNull())

test('finds only skills that can be installed', async () => {
  at.answers = { 'search?q=two+words&limit=30': { skills: [{ id: 'a/b/pdf', installs: 5 }, { id: 'open.example.com/x', installs: 9 }, 'bad'] } }
  expect(await search('two words')).toEqual([{ id: 'a/b/pdf', source: 'a/b', name: 'pdf', installs: 5 }])
})

test('shows all of a skill before it is installed, then installs exactly that', async () => {
  const seen = await look('a/b/pdf')
  expect(seen).toMatchObject({ name: 'pdf', description: 'Reads PDFs.', text: SKILL, files: ['scripts/go.py'], audits: [{ by: 'Gen', risk: 'safe' }, { by: 'Snyk', risk: 'high' }] })
  const dir = join(at.home, 'skills', 'pdf')
  at.answers['download/a/b/pdf'] = files(['scripts/go.py', 'print("other")'])
  await expect(install('a/b/pdf', seen.hash)).rejects.toThrow('changed since you opened it')
  expect(existsSync(dir)).toBe(false)
  await install('a/b/pdf', (await look('a/b/pdf')).hash)
  expect(readFileSync(join(dir, 'scripts/go.py'), 'utf8')).toBe('print("other")')
  expect(originOf(dir)).toBe('a/b/pdf')
  await expect(look('c/d/pdf').then((s) => install('c/d/pdf', s.hash))).rejects.toThrow('from a/b/pdf. Remove that one first.')
  await remove('pdf')
  expect(existsSync(dir)).toBe(false)
})

test("a skill of the user's own is neither replaced nor removed", async () => {
  at.home = tempFolder({ 'skills/pdf/SKILL.md': 'mine' })
  await expect(look('a/b/pdf').then((s) => install('a/b/pdf', s.hash))).rejects.toThrow('that you made')
  for (const name of ['pdf', '..', '', '.']) await expect(remove(name)).rejects.toThrow('Only skills from the store')
  expect(readFileSync(join(at.home, 'skills/pdf/SKILL.md'), 'utf8')).toBe('mine')
})

test.each(['../x.md', 'C:/x.md', 'a/../../x', 'a.md:hidden', '/x'])('a file at %s is refused', (path) => {
  expect(() => parseFiles(files([path, 'x']))).toThrow('outside workspace')
})

test('a skill cannot bring files for git', async () => {
  at.answers['download/a/b/pdf'] = files(['.git/config', 'x'])
  const { hash } = await look('a/b/pdf')
  await expect(install('a/b/pdf', hash)).rejects.toThrow('off limits')
  expect(existsSync(join(at.home, 'skills', 'pdf'))).toBe(false)
})

test.each([{}, { files: [] }, { files: [{ path: 'SKILL.md', contents: 'no head' }] }, { files: [{ path: 1, contents: 'x' }] }])('%j is refused', (json) => {
  expect(() => parseFiles(json)).toThrow()
})

test('without the scanners it still shows', async () => {
  delete at.answers['audit']
  expect((await look('a/b/pdf')).audits).toEqual([])
})
