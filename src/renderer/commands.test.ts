import { expect, test, vi } from 'vitest'
import { allCommands, matchKeybinding, parseKey, registerCommand, runCommand, setKeybindings } from './commands'

const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
  ({ key: k, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods }) as KeyboardEvent

test('a keybinding finds its command until it is unregistered', () => {
  const off = registerCommand({ id: 'x', title: 'X', keybinding: 'Ctrl+Shift+P', run: () => {} })
  expect(matchKeybinding(key('P', { ctrlKey: true, shiftKey: true }))?.id).toBe('x')
  expect(matchKeybinding(key('p', { ctrlKey: true, shiftKey: true }))?.id).toBe('x')
  expect(matchKeybinding(key('p', { ctrlKey: true }))).toBeUndefined()
  expect(matchKeybinding(key('P', { ctrlKey: true, shiftKey: true, altKey: true }))).toBeUndefined()
  off()
  expect(matchKeybinding(key('P', { ctrlKey: true, shiftKey: true }))).toBeUndefined()
  expect(allCommands()).toEqual([])
})

test('commands without a keybinding never match', () => {
  const off = registerCommand({ id: 'n', title: 'N', run: () => {} })
  expect(matchKeybinding(key('n'))).toBeUndefined()
  off()
})

test('a duplicate id throws', () => {
  const off = registerCommand({ id: 'x', title: 'X', run: () => {} })
  expect(() => registerCommand({ id: 'x', title: 'Y', run: () => {} })).toThrow('x')
  off()
})

test('running by id', () => {
  const run = vi.fn()
  const off = registerCommand({ id: 'go', title: 'Go', run })
  runCommand('go')
  expect(run).toHaveBeenCalledOnce()
  off()
})

test.each([
  ['ctrl + k', 'Ctrl+K'],
  ['shift+ctrl+p', 'Ctrl+Shift+P'],
  ['F5', 'F5'],
  ['Alt+up', 'Alt+ArrowUp'],
  ['Ctrl++', 'Ctrl++'],
  ['Ctrl+Space', 'Ctrl+Space'],
  ['k', null],
  ['Shift+K', null],
  ['Ctrl+', null],
  ['Ctrl+Foo', null],
  ['Ctrl+Ctrl+K', null],
  ['', null]
])('%s is read as %s', (typed, key) => {
  expect(parseKey(typed)).toBe(key)
})

test('the user’s shortcut replaces the default and wins over another command’s', () => {
  const offs = [
    registerCommand({ id: 'a', title: 'A', keybinding: 'Ctrl+A', run: () => {} }),
    registerCommand({ id: 'b', title: 'B', keybinding: 'Ctrl+B', run: () => {} }),
    registerCommand({ id: 'c', title: 'C', keybinding: 'Ctrl+C', run: () => {} })
  ]
  setKeybindings({ b: 'ctrl+a', c: null })
  expect(matchKeybinding(key('a', { ctrlKey: true }))?.id).toBe('b')
  expect(matchKeybinding(key('b', { ctrlKey: true }))).toBeUndefined()
  expect(matchKeybinding(key('c', { ctrlKey: true }))).toBeUndefined()
  setKeybindings({ a: 'nonsense' })
  expect(matchKeybinding(key('a', { ctrlKey: true }))?.id).toBe('a')
  setKeybindings({})
  offs.forEach((off) => off())
})

test('a digit is found although Shift types another character', () => {
  const off = registerCommand({ id: 'x', title: 'X', keybinding: 'Ctrl+Shift+5', run: () => {} })
  expect(matchKeybinding(key('%', { ctrlKey: true, shiftKey: true, code: 'Digit5' }))?.id).toBe('x')
  off()
})
