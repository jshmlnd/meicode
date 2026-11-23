import { beforeEach, expect, test } from 'vitest'
import { useStore } from './store'

const s = () => useStore.getState()
beforeEach(() => useStore.setState(useStore.getInitialState(), true))

test('toggling the active side view hides it, toggling again restores it', () => {
  s().toggleSideView('explorer')
  expect(s().sideView).toBe(null)
  s().toggleSideView('explorer')
  expect(s().sideView).toBe('explorer')
  s().toggleSideView('scm')
  expect(s().sideView).toBe('scm')
})

test('toggling the side bar brings back the view that was showing', () => {
  s().toggleSideView('scm')
  s().toggleSideBar()
  expect(s().sideView).toBe(null)
  s().toggleSideBar()
  expect(s().sideView).toBe('scm')
})

test('showPanel opens the panel on that tab', () => {
  s().showPanel('terminal')
  expect([s().panelOpen, s().panelTab]).toEqual([true, 'terminal'])
})

test('output collects lines per channel', () => {
  s().appendOutput('Git', 'a')
  s().appendOutput('Git', 'a')
  expect(s().output['Git']).toEqual(['a', 'a'])
  s().appendOutput('Other', 'x\ny\n')
  expect(s().output['Other']).toEqual(['x', 'y'])
})

test('a channel keeps its newest 5000 lines', () => {
  s().appendOutput('Git', Array.from({ length: 5001 }, (_, i) => String(i)).join('\n'))
  expect(s().output['Git']).toHaveLength(5000)
  expect(s().output['Git']![0]).toBe('1')
})
