import { expect, test } from 'vitest'
import { addRecent, removeRecent } from './recent'

test('newest first, deduped ignoring case, capped at 10', () => {
  expect(addRecent(['C:\\a', 'C:\\b'], 'c:\\B')).toEqual(['c:\\B', 'C:\\a'])
  const many = Array.from({ length: 10 }, (_, i) => `C:\\${i}`)
  expect(addRecent(many, 'C:\\new')).toEqual(['C:\\new', ...many.slice(0, 9)])
})

test('one is removed, however it is spelled', () => {
  expect(removeRecent(['C:\\a', 'C:\\b'], 'c:\\A')).toEqual(['C:\\b'])
})
