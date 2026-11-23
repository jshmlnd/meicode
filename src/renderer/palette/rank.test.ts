import { expect, test } from 'vitest'
import { rank } from './rank'

const items = (...labels: string[]) => labels.map((label) => ({ label, run: () => {} }))

test('fuzzy match, best first, misses dropped, capped', () => {
  const list = items('src/renderer/store.test.ts', 'src/renderer/store.ts', 'README.md')
  expect(rank(list, 'store.ts')[0]!.label).toBe('src/renderer/store.ts')
  expect(rank(list, 'zzz')).toEqual([])
  expect(rank(items(...Array.from({ length: 200 }, (_, i) => `f${i}`)), '')).toHaveLength(100)
})

test('50,000 files rank fast enough to type', () => {
  const list = items(...Array.from({ length: 50_000 }, (_, i) => `packages/component-${i % 300}/src/files/some/component/file-${i}.tsx`), 'deep/in/ComponentFile.tsx')
  for (const query of ['c', 'comp', 'componentfile']) {
    const started = performance.now()
    const found = rank(list, query)
    expect(performance.now() - started, query).toBeLessThan(150)
    expect(found).toHaveLength(100)
  }
  expect(rank(list, 'componentfile')[0]!.label).toBe('deep/in/ComponentFile.tsx')
})
