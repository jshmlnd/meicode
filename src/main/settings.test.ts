import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { DEFAULT_SETTINGS, loadSettings, setSetting } from './settings'

const file = (text: string) => {
  const p = join(mkdtempSync(join(tmpdir(), 'meicode-set-')), 'settings.json')
  writeFileSync(p, text)
  return p
}

test('missing file gives the defaults', () => {
  expect(loadSettings(join(tmpdir(), 'nope', 'settings.json'))).toEqual({
    'editor.fontSize': 14,
    'editor.tabSize': 4,
    'editor.wordWrap': 'off',
    'terminal.shell': null,
    'git.blame.inline': true,
    'ai.ollama.url': 'http://localhost:11434',
    'editor.formatOnSave': false,
    'workbench.colorTheme': null,
    'workbench.iconTheme': null,
    'github.clientId': null,
    'debug.jsDebugPath': null,
    'liveshare.server': null,
    'liveshare.name': null
  })
})

test('a set key overrides only itself', () => {
  expect(loadSettings(file('{"editor.fontSize": 16}'))).toEqual({ ...DEFAULT_SETTINGS, 'editor.fontSize': 16 })
})

test.each(['{oops', 'null', '[]', '"x"'])('invalid content %s gives the defaults', (text) => {
  expect(loadSettings(file(text))).toEqual(DEFAULT_SETTINGS)
})

test.each([
  '{"editor.fontSize": "big"}',
  '{"editor.fontSize": -1}',
  '{"editor.wordWrap": "sideways"}',
  '{"terminal.shell": 5}',
  '{"git.blame.inline": "yes"}',
  '{"ai.ollama.url": "localhost"}',
  '{"ai.ollama.url": "file:///c:/x"}',
  '{"ai.ollama.url": 5}',
  '{"editor.formatOnSave": 1}',
  '{"workbench.colorTheme": 5}',
  '{"workbench.iconTheme": {}}',
  '{"github.clientId": 5}',
  '{"debug.jsDebugPath": 5}',
  '{"liveshare.server": 5}',
  '{"liveshare.name": false}'
])('wrongly typed %s falls back to the default', (text) => {
  expect(loadSettings(file(text))).toEqual(DEFAULT_SETTINGS)
})

test('a shell path is kept', () => {
  expect(loadSettings(file('{"terminal.shell": "bash.exe"}'))['terminal.shell']).toBe('bash.exe')
})

test('a file saved with a BOM still loads', () => {
  expect(loadSettings(file('﻿{"editor.tabSize": 2}'))['editor.tabSize']).toBe(2)
})

test('one setting is changed, and the others are kept', () => {
  const f = file('\uFEFF{"editor.tabSize": 2, "mine": [1]}')
  setSetting(f, 'workbench.colorTheme', 'Night')
  expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ 'editor.tabSize': 2, mine: [1], 'workbench.colorTheme': 'Night' })
  setSetting(f, 'workbench.colorTheme', null)
  expect(loadSettings(f)['workbench.colorTheme']).toBeNull()
  const fresh = join(mkdtempSync(join(tmpdir(), 'meicode-set-')), 'settings.json')
  setSetting(fresh, 'workbench.iconTheme', 'x')
  expect(JSON.parse(readFileSync(fresh, 'utf8'))).toEqual({ 'workbench.iconTheme': 'x' })
})

test.each(['{oops', 'null', '[]', '"x"', ''])('settings with a mistake (%s) are not written over', (text) => {
  const f = file(text)
  expect(() => setSetting(f, 'workbench.colorTheme', 'Night')).toThrow('settings.json has a mistake. Correct it first.')
  expect(readFileSync(f, 'utf8')).toBe(text)
})

test('a wrong value or an unknown setting is refused', () => {
  const f = file('{}')
  expect(() => setSetting(f, 'workbench.colorTheme', 5)).toThrow('cannot be 5')
  expect(() => setSetting(f, 'toString' as never, 'x')).toThrow()
  expect(() => setSetting(f, 'mine' as never, 'x')).toThrow()
  expect(readFileSync(f, 'utf8')).toBe('{}')
})
