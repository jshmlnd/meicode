import { expect, test } from 'vitest'
import { completable } from './completable'
import { around, cleanCompletion } from './completions'

test('takes the text around the cursor', () => {
  expect(around('abc', 0)).toEqual({ before: '', after: 'abc' })
  expect(around('abc', 3)).toEqual({ before: 'abc', after: '' })
  const long = 'x'.repeat(10_000)
  const { before, after } = around(long, 6000)
  expect([before.length, after.length]).toEqual([4000, 1000])
})

test('cuts no letter in half', () => {
  const text = '😀'.repeat(5000)
  const { before, after } = around(text, 5001 * 2 - 1 - 1)
  expect(before.isWellFormed() && after.isWellFormed()).toBe(true)
  expect(around('x' + text, 5001).before.isWellFormed()).toBe(true)
})

test.each([
  ['foo()', 'x = ', 'foo()'],
  ['```ts\nfoo()\nbar()\n```', 'x = ', 'foo()\nbar()'],
  ['```\nfoo()\n```\n', 'x = ', 'foo()'],
  ['const x = foo()', 'a\nconst x = ', 'foo()'],
  ['const x = foo()', 'a\n  const x = ', 'foo()'],
  ['foo()\n\n', 'x = ', 'foo()'],
  ['  indented', '', '  indented'],
  ['', 'x', ''],
  ['   \n', 'x', '']
])('%j after %j gives %j', (raw, before, expected) => {
  expect(cleanCompletion(raw, before)).toBe(expected)
})

test('only files of the workspace, and none that hold secrets by name', () => {
  for (const doc of ['src/a.ts', 'environment.ts', '.envoy/x.yml']) expect([doc, completable(doc)]).toEqual([doc, true])
  for (const doc of [undefined, '.env', 'sub/.env.local', 'sub/.ENV', ':note/1', ':settings']) expect([doc, completable(doc)]).toEqual([doc, false])
})
