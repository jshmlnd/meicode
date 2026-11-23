import { expect, test, vi } from 'vitest'
import { allCommands, matchKeybinding, registerCommand, runCommand } from './commands'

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
