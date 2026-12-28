import { expect, test } from 'vitest'
import fixtures from '../lsp/fixtures.json'
import { type OutlineNode, toNodes } from './nodes'

const tree = (nodes: OutlineNode[] | undefined): unknown =>
  nodes?.map((n) => [n.id, n.name, n.at.line, n.at.column, ...(n.children ? [tree(n.children)] : [])])

test('symbols of each server', () => {
  expect(tree(toNodes(fixtures.typescript.symbols as never))).toEqual([['0', 'x', 1, 7], ['1', 'unused', 2, 5]])
  expect(tree(toNodes(fixtures.python.symbols as never))).toEqual([
    ['0', 'f', 2, 5, [['0/0', 'a', 2, 7], ['0/1', 'b', 2, 15]]],
    ['1', 'C', 4, 7, [['1/0', 'm', 5, 7]]]
  ])
  expect(tree(toNodes(fixtures.css.symbols as never))).toEqual([['0', 'body', 1, 1]])
  // This one says only the name of what a symbol is in.
  expect(tree(toNodes(fixtures.html.symbols as never))).toEqual([
    ['0', 'html', 2, 1, [['0/0', 'body', 2, 7, [['0/0/0', 'div#x', 2, 13, [['0/0/0/0', 'p', 2, 25]]], ['0/0/1', '?', 2, 40]]]]]
  ])
  expect(toNodes([])).toEqual([])
})

const flat = (name: string, line: number, end: number, containerName?: string) => ({
  name, kind: 8 as const, containerName, location: { uri: '', range: { start: { line, character: 0 }, end: { line: end, character: 9 } } }
})

test('the same name twice: the one it is inside of', () => {
  const names = (n: OutlineNode[] | undefined): unknown => n?.map((x) => (x.children ? [x.name, names(x.children)] : x.name))
  expect(names(toNodes([flat('div', 0, 2), flat('a', 1, 1, 'div'), flat('div', 3, 5), flat('b', 4, 4, 'div'), flat('c', 6, 6, 'gone')]))).toEqual([
    ['div', ['a']], ['div', ['b']], 'c'
  ])
})

test('a huge file is quick', () => {
  const start = performance.now()
  toNodes(Array.from({ length: 5000 }, (_, i) => flat(`s${i}`, i, i + 1, i % 10 ? `s${i - (i % 10)}` : undefined)))
  expect(performance.now() - start).toBeLessThan(100)
})

test('what is no symbol is left out', () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
  const good = { name: 'a', kind: 1, range, selectionRange: range }
  expect(toNodes([null, 5, { name: 'x' }, { ...good, name: {} }, { ...good, children: [null, good] }] as never).map((n) => [n.name, n.children?.length])).toEqual([['a', 1]])
  expect(toNodes('x' as never)).toEqual([])
})
