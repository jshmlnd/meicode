import { expect, test } from 'vitest'
import { closeTab, cycleTab, docKey, type EditorState, isDocOpen, isMedia, noteId, openTab, orderTabs, previewOf, renamePath, replaceTab, SETTINGS_DOC, splitRight, type Tab, tabKey, togglePreview } from './tabs'

const file = (path: string): Tab => ({ kind: 'file', path })
const k = (path: string) => tabKey(file(path))
const start: EditorState = { groups: [{ id: 'g1', tabs: [], active: null }], activeGroup: 'g1' }
const open = (...paths: string[]) => paths.reduce((s, p) => openTab(s, 'g1', file(p)), start)
const g1 = (s: EditorState) => s.groups.find((g) => g.id === 'g1')!
const paths = (s: EditorState) => g1(s).tabs.map((t) => ('path' in t ? t.path : t.kind))

test('opening adds tabs and focuses the newest', () => {
  expect(paths(open('a', 'b'))).toEqual(['a', 'b'])
  expect(g1(open('a', 'b')).active).toBe(k('b'))
})

test('opening an open tab focuses it without duplicating', () => {
  const s = open('a', 'b', 'a')
  expect(paths(s)).toEqual(['a', 'b'])
  expect(g1(s).active).toBe(k('a'))
})

test('closing the active tab focuses the right neighbour, else the left', () => {
  const abc = open('a', 'b', 'c')
  expect(g1(closeTab(abc, 'g1', k('c'))).active).toBe(k('b'))
  expect(g1(closeTab(openTab(abc, 'g1', file('b')), 'g1', k('b'))).active).toBe(k('c'))
})

test('closing an inactive tab keeps the active one', () => {
  expect(g1(closeTab(open('a', 'b'), 'g1', k('a'))).active).toBe(k('b'))
})

test('closing the only tab keeps the only group, empty', () => {
  expect(closeTab(open('a'), 'g1', k('a'))).toEqual(start)
})

test('a moved tab keeps its new place, and the open tab stays open', () => {
  const s = orderTabs(open('a', 'b', 'c'), 'g1', [k('c'), k('a'), k('b')])
  expect(paths(s)).toEqual(['c', 'a', 'b'])
  expect(g1(s).active).toBe(k('c'))
  expect(g1(cycleTab(s, 1)).active).toBe(k('a'))
})

test('splitting opens the active tab in a new group to the right', () => {
  const s = splitRight(open('b', 'a'), 'g1')
  expect(s.groups.map((g) => g.tabs.length)).toEqual([2, 1])
  expect(s.groups[1]).toMatchObject({ tabs: [file('a')], active: k('a') })
  expect(s.activeGroup).toBe(s.groups[1]!.id)
  expect(splitRight(start, 'g1')).toEqual(start)
})

test('group ids stay unique after closing and splitting again', () => {
  let s = splitRight(splitRight(open('a'), 'g1'), 'g1')
  s = closeTab(s, s.groups[1]!.id, k('a'))
  s = splitRight(s, 'g1')
  expect(new Set(s.groups.map((g) => g.id)).size).toBe(s.groups.length)
})

test('emptying a second group removes it and returns focus', () => {
  const s = splitRight(open('a'), 'g1')
  const closed = closeTab(s, s.activeGroup, k('a'))
  expect(closed.groups).toHaveLength(1)
  expect(closed.activeGroup).toBe('g1')
})

test('emptying the first group while another has tabs removes the first', () => {
  const s = splitRight(open('a'), 'g1')
  const closed = closeTab(s, 'g1', k('a'))
  expect(closed.groups.map((g) => g.id)).toEqual([s.activeGroup])
})

test('cycling wraps both ways', () => {
  const abc = open('a', 'b', 'c')
  expect(g1(cycleTab(abc, 1)).active).toBe(k('a'))
  expect(g1(cycleTab(abc, -1)).active).toBe(k('b'))
  expect(cycleTab(start, 1)).toEqual(start)
})

test('which document a tab edits', () => {
  expect(docKey(file('a'))).toBe('a')
  expect(docKey({ kind: 'diff', path: 'a', staged: false })).toBe('a')
  expect(docKey({ kind: 'diff', path: 'a', staged: true })).toBe(null)
  expect(docKey({ kind: 'diff', path: 'a', staged: false, checkpoint: 'git:1' })).toBe('a')
  const versions = [1, 2].map((id): Tab => ({ kind: 'diff', path: 'a', staged: false, version: { id, time: 5 } }))
  expect(docKey(versions[0]!)).toBe('a')
  expect(new Set([...versions, { kind: 'diff', path: 'a', staged: false } as Tab].map(tabKey)).size).toBe(3)
  const range = { base: 'b', head: 'h' }
  expect(docKey({ kind: 'diff', path: 'a', staged: true, range })).toBe(null)
  expect(tabKey({ kind: 'diff', path: 'a', staged: true, range })).not.toBe(tabKey({ kind: 'diff', path: 'a', staged: true }))
  expect(tabKey({ kind: 'diff', path: 'a', staged: true, range })).not.toBe(tabKey({ kind: 'diff', path: 'a', staged: true, range: { base: 'b', head: 'h2' } }))
  const keys = [undefined, 'git:1', 'git:2'].map((checkpoint) => tabKey({ kind: 'diff', path: 'a', staged: false, checkpoint }))
  expect(new Set(keys).size).toBe(3)
  expect(docKey({ kind: 'settings' })).toBe(SETTINGS_DOC)
})

test('a document stays open while any tab in any group edits it', () => {
  const s = splitRight(open('a'), 'g1')
  const closed = closeTab(s, 'g1', k('a'))
  expect(isDocOpen(closed, 'a')).toBe(true)
  expect(isDocOpen(closeTab(closed, closed.activeGroup, k('a')), 'a')).toBe(false)
})

test('renaming a file or a parent folder updates its tabs', () => {
  const s = open('src/a.ts', 'src2/b.ts')
  expect(paths(renamePath(s, 'src/a.ts', 'src/z.ts'))).toEqual(['src/z.ts', 'src2/b.ts'])
  const moved = renamePath(s, 'src', 'lib')
  expect(paths(moved)).toEqual(['lib/a.ts', 'src2/b.ts'])
  expect(g1(renamePath(openTab(s, 'g1', file('src/a.ts')), 'src', 'lib')).active).toBe(k('lib/a.ts'))
})

test('a note tab has its own document', () => {
  const tab = { kind: 'note', id: 3 } as const
  expect([tabKey(tab), docKey(tab)]).toEqual(['note:3', ':note/3'])
  expect([noteId(':note/3'), noteId(':settings'), noteId('note/3')]).toEqual([3, null, null])
})

test('preview is toggled per group', () => {
  const s = splitRight(openTab(start, 'g1', { kind: 'note', id: 1 }), 'g1')
  expect(togglePreview(s).groups.map((g) => !!g.preview)).toEqual([false, true])
  expect(togglePreview(togglePreview(s)).groups.map((g) => !!g.preview)).toEqual([false, false])
})

test('images and videos are shown; an SVG is text with a preview', () => {
  expect([file('a.png'), file('a/B.MP4'), file('a.svg'), file('a.ts')].map(isMedia)).toEqual([true, true, false, false])
  expect([previewOf(file('a.SVG')), previewOf(file('a.png'))]).toEqual(['image', null])
  expect(isMedia({ kind: 'diff', path: 'a.png', staged: false })).toBe(false)
})

test('notes, Markdown, JSON and tables can be previewed', () => {
  expect([previewOf({ kind: 'note', id: 1 }), previewOf(file('README.md')), previewOf(file('a/B.MARKDOWN'))]).toEqual(['markdown', 'markdown', 'markdown'])
  expect([previewOf(file('a.json')), previewOf(file('a/B.CSV')), previewOf(file('a.tsv'))]).toEqual(['json', 'table', 'table'])
  expect([previewOf(file('a.ts')), previewOf({ kind: 'settings' }), previewOf({ kind: 'diff', path: 'a.md', staged: false }), previewOf(undefined)]).toEqual([
    null, null, null, null
  ])
})

test('the workflow tab and a text tab share one document', () => {
  const tab: Tab = { kind: 'workflow', path: '.meicode/workflow.json' }
  expect([tabKey(tab), docKey(tab)]).toEqual(['workflow', docKey(file('.meicode/workflow.json'))])
  const moved = renamePath(openTab(start, 'g1', tab), '.meicode', 'old')
  expect(g1(moved).tabs[0]).toMatchObject({ path: 'old/workflow.json' })
  expect(g1(moved).active).toBe('workflow')
})

test('a new text file has a document, pages have none', () => {
  expect([tabKey({ kind: 'untitled', id: 2 }), docKey({ kind: 'untitled', id: 2 })]).toEqual(['untitled:2', ':untitled/2'])
  expect([docKey({ kind: 'preferences' }), docKey({ kind: 'help', page: 'about' })]).toEqual([null, null])
})

test('saving as puts the new file where the tab was', () => {
  const s: EditorState = { groups: [{ id: 'g1', tabs: [file('a'), { kind: 'untitled', id: 1 }, file('b')], active: 'untitled:1' }], activeGroup: 'g1' }
  expect(replaceTab(s, 'g1', 'untitled:1', file('c')).groups[0]).toMatchObject({ tabs: [file('a'), file('c'), file('b')], active: 'file:c' })
  expect(replaceTab(s, 'g1', 'untitled:1', file('b')).groups[0]).toMatchObject({ tabs: [file('a'), file('b')], active: 'file:b' })
})
