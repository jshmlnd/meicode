import { expect, test } from 'vitest'
import { hunkAtLine, hunksBetween as tryHunks, revertHunk, stageHunk } from './hunks'

const hunksBetween = (a: string, b: string) => tryHunks(a, b)!

const base = 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n'
const current = base.replace('b', 'B').replace('i', 'I')

test('separate changes are separate hunks', () => {
  const hunks = hunksBetween(base, current)
  expect(hunks).toHaveLength(2)
  expect(hunkAtLine(hunks, 2)).toBe(hunks[0])
  expect(hunkAtLine(hunks, 9)).toBe(hunks[1])
  expect(hunkAtLine(hunks, 5)).toBeUndefined()
})

test('staging or reverting one hunk leaves the other alone', () => {
  const [, second] = hunksBetween(base, current)
  expect(stageHunk(base, current, second!)).toBe(base.replace('i', 'I'))
  expect(revertHunk(base, current, second!)).toBe(base.replace('b', 'B'))
})

test.each([
  ['insert at the top', 'a\nb\n', 'new\na\nb\n'],
  ['insert at the end', 'a\n', 'a\nb\nc\n'],
  ['delete the middle', 'a\nb\nc\n', 'a\nc\n'],
  ['delete everything', 'a\nb\n', ''],
  ['fill an empty file', '', 'a\nb\n'],
  ['add the final newline', 'a\nb', 'a\nb\n'],
  ['drop the final newline', 'a\nb\n', 'a\nb'],
  ['edit a last line without newline', 'a\nb', 'a\nc'],
  ['swap', 'a\nb\nc\n', 'c\nb\na\n']
])('%s: staging every hunk gives the new text, reverting every hunk the old', (_name, from, to) => {
  let staged = from
  while (staged !== to) staged = stageHunk(staged, to, hunksBetween(staged, to)[0]!)
  let reverted = to
  while (reverted !== from) reverted = revertHunk(from, reverted, hunksBetween(from, reverted)[0]!)
  expect([staged, reverted]).toEqual([to, from])
})

test('a deletion is found from the lines around it', () => {
  const hunks = hunksBetween('a\nb\nc\n', 'a\nc\n')
  expect([hunkAtLine(hunks, 1), hunkAtLine(hunks, 2)]).toEqual([hunks[0], hunks[0]])
  expect(hunkAtLine(hunks, 3)).toBeUndefined()
})

test('a huge rewrite gives up quickly instead of guessing', () => {
  const lines = (seed: string) => Array.from({ length: 20_000 }, (_, i) => `${seed}${(i * 7919) % 10_007}`).join('\n')
  const started = performance.now()
  expect(tryHunks(lines('x'), lines('y'), 50)).toBe(null)
  expect(performance.now() - started).toBeLessThan(300)
})
