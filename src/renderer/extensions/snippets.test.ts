import { expect, test } from 'vitest'
import { readSnippets, typedOf } from './snippets'

test('prefixes and bodies as text or as lists', () => {
  expect(
    readSnippets({
      'A loop': { prefix: ['for', 'fo'], body: ['for (${1:i}) {', '\t$0', '}'], description: ['two', 'lines'], scope: 'javascript' },
      Log: { prefix: 'log', body: 'console.log($1)' },
      'No name': { prefix: 'x', body: 'y', description: 5 }
    })
  ).toEqual([
    { prefix: 'for', body: 'for (${1:i}) {\n\t$0\n}', description: 'two\nlines' },
    { prefix: 'fo', body: 'for (${1:i}) {\n\t$0\n}', description: 'two\nlines' },
    { prefix: 'log', body: 'console.log($1)', description: 'Log' },
    { prefix: 'x', body: 'y', description: 'No name' }
  ])
})

test('wrong types are dropped', () => {
  for (const wrong of [null, 1, 'x', [], {}, { a: null }, { a: 5 }, { a: {} }, { a: { prefix: 'x' } }, { a: { body: 'x' } }, { a: { prefix: 5, body: 'x' } }, { a: { prefix: 'x', body: {} } }, { a: { prefix: [], body: 'x' } }, { a: { prefix: '', body: 'x' } }, { a: { prefix: 'x', body: [5] } }]) {
    expect(readSnippets(wrong), JSON.stringify(wrong)).toEqual([])
  }
})

test('there is an end to how many', () => {
  expect(readSnippets(Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [`s${i}`, { prefix: `p${i}`, body: 'x' }])))).toHaveLength(5000)
})

test('how much of a prefix is typed already', () => {
  expect(typedOf('log', '  lo')).toBe(2)
  expect(typedOf('log', '  a.LO')).toBe(2)
  expect(typedOf('!doc', '!do')).toBe(3)
  expect(typedOf('for-of', 'x for-')).toBe(4)
  expect(typedOf('#region', '')).toBe(0)
  expect(typedOf('log', 'xyz')).toBe(0)
})
