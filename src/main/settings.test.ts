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
    'files.autoSave': false,
    'updates.checkAtStart': true,
    'layout.density': 'comfortable',
    'editor.colorTheme': null,
    'explorer.iconTheme': null,
    keybindings: {},
    snippets: {},
    'editor.formatOnSave': false,
    'github.clientId': null,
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
  '{"files.autoSave": "yes"}',
  '{"layout.density": "huge"}',
  '{"keybindings": {"a": 5}}',
  '{"keybindings": []}',
  '{"snippets": {"a": {"prefix": "x"}}}',
  '{"editor.formatOnSave": 1}',
  '{"github.clientId": 5}',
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

test('setting one keeps everything else in the file', () => {
  const p = file('﻿{"mine": 1, "editor.tabSize": 2}')
  setSetting(p, 'editor.fontSize', 20)
  expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual({ mine: 1, 'editor.tabSize': 2, 'editor.fontSize': 20 })
  const fresh = join(mkdtempSync(join(tmpdir(), 'meicode-set-')), 'settings.json')
  setSetting(fresh, 'files.autoSave', true)
  expect(loadSettings(fresh)).toEqual({ ...DEFAULT_SETTINGS, 'files.autoSave': true })
})

test('a file with a mistake, a wrong value or an unknown key is not written', () => {
  const p = file('{oops')
  expect(() => setSetting(p, 'editor.fontSize', 20)).toThrow('mistake')
  expect(readFileSync(p, 'utf8')).toBe('{oops')
  const good = file('{}')
  expect(() => setSetting(good, 'editor.fontSize', -1)).toThrow()
  expect(() => setSetting(good, 'toString', 'x')).toThrow()
  expect(readFileSync(good, 'utf8')).toBe('{}')
})
