import { expect, test } from 'vitest'
import { rank } from './rank'

const items = (...labels: string[]) => labels.map((label) => ({ label, run: () => {} }))

test('fuzzy match, best first, misses dropped, capped', () => {
  const list = items('src/renderer/store.test.ts', 'src/renderer/store.ts', 'README.md')
  expect(rank(list, 'store.ts')[0]!.label).toBe('src/renderer/store.ts')
  expect(rank(list, 'zzz')).toEqual([])
  expect(rank(items(...Array.from({ length: 200 }, (_, i) => `f${i}`)), '')).toHaveLength(100)
})
