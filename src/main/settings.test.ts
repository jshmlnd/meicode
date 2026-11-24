import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { DEFAULT_SETTINGS, loadSettings } from './settings'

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
    'editor.formatOnSave': false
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
  '{"editor.formatOnSave": 1}'
])('wrongly typed %s falls back to the default', (text) => {
  expect(loadSettings(file(text))).toEqual(DEFAULT_SETTINGS)
})

test('a shell path is kept', () => {
  expect(loadSettings(file('{"terminal.shell": "bash.exe"}'))['terminal.shell']).toBe('bash.exe')
})

test('a file saved with a BOM still loads', () => {
  expect(loadSettings(file('﻿{"editor.tabSize": 2}'))['editor.tabSize']).toBe(2)
})
