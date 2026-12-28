import { existsSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { findSkills, frontmatter, onByDefault, skillFile } from './skills'
import { tempFolder } from './testing'

const skill = (head: string, body = 'Do it.') => `---\n${head}\n---\n\n${body}\n`

test.each([
  ['name: a\ndescription: plain: with a colon', 'plain: with a colon'],
  ['name: a\ndescription: "You MUST \\"quote\\" - it"', 'You MUST "quote" - it'],
  ["name: a\ndescription: 'it''s'", "it's"],
  ['name: a\ndescription: >\n  folded\n  over lines\nlicense: MIT', 'folded over lines'],
  ['name: a\ndescription: >-\n  folded', 'folded'],
  ['description: |\n  kept\n  lines\nname: a', 'kept\nlines']
])('reads %j', (head, description) => {
  expect(frontmatter(skill(head))).toEqual({ name: 'a', description })
  expect(frontmatter('\ufeff' + skill(head).replaceAll('\n', '\r\n'))).toEqual({ name: 'a', description })
})

test.each(['', 'no head', '---\nname: a\n---\n', '---\ndescription: a\n---\n', '---\nname: a\ndescription: b\n'])('%j is no skill', (text) => {
  expect(frontmatter(text)).toBeNull()
})

test('finds skills by folder, skips broken ones, and names pack skills by their pack', () => {
  const dir = tempFolder({
    'one/SKILL.md': skill('name: other-name\ndescription: First'),
    'two/SKILL.md': 'nothing here',
    'big/SKILL.md': skill('name: big\ndescription: Big', 'x'.repeat(201_000)),
    'empty/README.md': '',
    'plugin.json': '{}'
  })
  expect(findSkills(dir)).toEqual([{ name: 'one', description: 'First', dir: join(dir, 'one'), tokens: 13 }])
  expect(findSkills(dir, 'pack').map((s) => s.name)).toEqual(['pack:one'])
  expect(findSkills(join(dir, 'missing'))).toEqual([])
})

test.each([['ponytail', 6], ['superpowers', 15]])('every skill of the %s pack is found, with its license', (pack, count) => {
  const dir = join('resources/skills', pack)
  const found = findSkills(join(dir, 'skills'), pack)
  expect(found.length).toBe(count)
  for (const s of found) expect(s.description.length).toBeGreaterThan(20)
  expect(existsSync(join(dir, 'LICENSE'))).toBe(true)
})

test('exactly two skills start always on', () => {
  const names = ['ponytail', 'superpowers'].flatMap((p) => findSkills(join('resources/skills', p, 'skills'), p).map((s) => s.name))
  expect(names.filter((n) => onByDefault('bundled', n))).toEqual(['ponytail:ponytail', 'superpowers:using-superpowers'])
  expect(onByDefault('repo', 'ponytail:ponytail')).toBe(false)
})

test('a supporting file is read from inside the skill only', () => {
  const dir = tempFolder({ 's/SKILL.md': 'a', 's/ref/b.md': 'b', 'secret.txt': 'x' })
  symlinkSync(dir, join(dir, 's', 'out'), 'junction')
  expect(skillFile(join(dir, 's'), 'ref/b.md')).toBe('b')
  for (const bad of ['../secret.txt', 'out/secret.txt', 'C:/Windows/win.ini', join(dir, 'secret.txt')]) {
    expect(() => skillFile(join(dir, 's'), bad)).toThrow('outside workspace')
  }
  expect(() => skillFile(join(dir, 's'), 'ref')).toThrow()
})
