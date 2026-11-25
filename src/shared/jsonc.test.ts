import { expect, test } from 'vitest'
import { parseJsonc } from './jsonc'

test('comments and trailing commas are left out', () => {
  expect(
    parseJsonc(`\uFEFF// a theme
{
  /* colors */ "a": 1, // one
  "b": [1, 2, /* last */ ], /* end
  */
}
// done`)
  ).toEqual({ a: 1, b: [1, 2] })
  expect(parseJsonc('[1,\r\n]')).toEqual([1])
  expect(parseJsonc('{"a": {"b": 1,},}')).toEqual({ a: { b: 1 } })
})

test('text in strings stays as it is', () => {
  const value = { '//': ',', url: 'http://x/*y*/', quote: 'a"// b', slash: 'c\\', list: ',]', brace: ',}' }
  expect(parseJsonc(JSON.stringify(value))).toEqual(value)
  expect(parseJsonc('{"a\\\\": "//\\"", }')).toEqual({ 'a\\': '//"' })
})

test('broken text throws', () => {
  for (const bad of ['', '{', '{"a": }', '/* open', '"open', '{"a": "open}', '[1 2]', 'nope', '[1]]']) {
    expect(() => parseJsonc(bad), bad).toThrow()
  }
})

test('large text is fast, and a long string is no problem', () => {
  const large = `{ // c\n"a": [${'{"name": "x", /* y */ "n": [1,2,],},\n'.repeat(60_000)}]}`
  expect(large.length).toBeGreaterThan(2_000_000)
  const start = performance.now()
  expect((parseJsonc(large) as { a: unknown[] }).a).toHaveLength(60_000)
  expect(performance.now() - start).toBeLessThan(400)
  const text = '\\"/,'.repeat(1_000_000)
  expect(parseJsonc(JSON.stringify({ text }))).toEqual({ text })
  expect(() => parseJsonc('"'.repeat(100_001))).toThrow()
  expect(() => parseJsonc('/*'.repeat(50_000))).toThrow()
})
