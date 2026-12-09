// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest'
import { breakpointsFor, change, loadBreakpoints, remove, removeAll, renameBreakpoints, toggle, useBreakpoints } from './breakpoints'

const lines = () => useBreakpoints.getState().list.map((b) => `${b.path}:${b.line}`)
beforeEach(() => {
  localStorage.clear()
  loadBreakpoints('E:\\ws')
})

test('toggle, edit, disable and remove, without minding case', () => {
  toggle('src/A.js', 3)
  toggle('b.js', 1)
  expect(breakpointsFor('SRC/a.js')).toEqual([{ path: 'src/A.js', line: 3, enabled: true }])
  change(breakpointsFor('src/a.js')[0]!, { condition: 'x > 1', enabled: false })
  expect(breakpointsFor('src/a.js')[0]).toMatchObject({ condition: 'x > 1', enabled: false })
  toggle('SRC/A.JS', 3)
  expect(lines()).toEqual(['b.js:1'])
  remove(breakpointsFor('b.js')[0]!)
  toggle('b.js', 2)
  removeAll()
  expect(lines()).toEqual([])
})

test('kept per folder, without what the adapter said', () => {
  toggle('a.js', 2)
  change(breakpointsFor('a.js')[0]!, { verified: false, message: 'No code here.', logMessage: 'hi' })
  loadBreakpoints('E:\\other')
  expect(lines()).toEqual([])
  loadBreakpoints('e:\\WS')
  expect(useBreakpoints.getState().list).toEqual([{ path: 'a.js', line: 2, enabled: true, logMessage: 'hi' }])
})

test('broken storage starts with none', () => {
  for (const broken of ['{', 'null', '{"list":5}', '{"list":[null,{"path":1,"line":2},{"path":"a","line":1.5}]}']) {
    localStorage.setItem('meicode.breakpoints:e:\\ws', broken)
    loadBreakpoints('E:\\ws')
    expect(lines()).toEqual([])
  }
})

test('renames of files and folders', () => {
  toggle('src/a.js', 1)
  toggle('src/deep/b.js', 2)
  toggle('src.js', 3)
  renameBreakpoints('src', 'lib')
  renameBreakpoints('lib/a.js', 'c.js')
  expect(lines()).toEqual(['c.js:1', 'lib/deep/b.js:2', 'src.js:3'])
})
