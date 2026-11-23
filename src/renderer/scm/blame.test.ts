import { expect, test } from 'vitest'
import { blameText, savedLine } from './blame'
import { hunksBetween } from './hunks'

const now = Date.UTC(2026, 0, 10)
const line = (ago: number, more = {}) => ({
  line: 1, sha: 'abc', author: 'Ana', authorTime: now / 1000 - ago, summary: 'fix x', ...more
})

test('who, when, what', () => {
  expect(blameText(line(3 * 86400), now)).toBe('Ana, 3 days ago • fix x')
  expect(blameText(line(86400), now)).toBe('Ana, 1 day ago • fix x')
  expect(blameText(line(90 * 60), now)).toBe('Ana, 1 hour ago • fix x')
  expect(blameText(line(10), now)).toBe('Ana, just now • fix x')
  expect(blameText(line(800 * 86400), now)).toBe('Ana, 2 years ago • fix x')
})

test('not committed yet, and unknown', () => {
  expect(blameText(line(0, { sha: '0'.repeat(40) }), now)).toBe('You, Uncommitted changes')
  expect(blameText(undefined, now)).toBe('')
})

test('unsaved edits shift lines and hide the edited ones', () => {
  const hunks = hunksBetween('a\nb\nc\nd\n', 'new\na\nB\nd\n')!
  expect([1, 2, 3, 4].map((l) => savedLine(hunks, l))).toEqual([undefined, 1, undefined, 4])
})
