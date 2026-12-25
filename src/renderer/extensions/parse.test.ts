import { afterEach, expect, test } from 'vitest'
import { LANGUAGE_IDS, languageForPath, languageIds, setExtraLanguages } from '../../shared/languages'
import { fileIcon, folderIcon, iconUrl, setIconTheme } from '../explorer/icons'
import { drawingsOf, near, readGrammar, readIcons, readRules, readSnippets, readTheme } from './parse'

afterEach(() => {
  setExtraLanguages([])
  setIconTheme(null)
})

const files = (all: Record<string, unknown>) => async (path: string) => {
  if (!(path in all)) throw new Error(`no ${path}`)
  return JSON.stringify(all[path])
}

test('paths are read from the file they stand in, and stay inside', () => {
  expect(near('themes/dark.json', './base.json')).toBe('themes/base.json')
  expect(near('a/b/icons.json', '../../img\\x.svg')).toBe('img/x.svg')
  expect(near('a.json', '../../../x')).toBe('x')
})

test('a theme starts from the one it includes', async () => {
  const theme = await readTheme('t/a.json', files({
    't/a.json': { include: './b.json', colors: { 'editor.background': '#111', 'editor.foreground': 'red', x: null }, tokenColors: [{ scope: 'a, b', settings: { foreground: '#fff', fontStyle: 'italic' } }] },
    't/b.json': { colors: { 'editor.background': '#222', focusBorder: '#123456' }, tokenColors: [{ settings: { foreground: '#eee' } }, 7, { scope: ['c'], settings: { foreground: 'nope' } }] }
  }), false)
  expect(theme).toEqual({
    type: 'dark',
    colors: { 'editor.background': '#111', 'editor.foreground': '#eee', focusBorder: '#123456' },
    settings: [{ settings: { foreground: '#eee' } }, { scope: ['c'], settings: {} }, { scope: ['a', 'b'], settings: { foreground: '#fff', fontStyle: 'italic' } }]
  })
  await expect(readTheme('t/a.json', files({ 't/a.json': { include: './a.json' } }), false)).rejects.toThrow('includes itself')
})

test('icons are found by the path of their drawing', () => {
  const icons = readIcons('dist/icons.json', JSON.stringify({
    iconDefinitions: { f: { iconPath: './../img/file.svg' }, ts: { iconPath: '../img/ts.svg' }, d: { iconPath: '../img/dir.svg' }, font: { fontCharacter: 'x' } },
    file: 'f', folder: 'd', fileExtensions: { TS: 'ts', js: 'gone', py: 'font' }, languageIds: { typescriptreact: 'ts' }, folderNames: { src: 'd' }
  }))
  expect(drawingsOf(icons).sort()).toEqual(['img/dir.svg', 'img/file.svg', 'img/ts.svg'])
  setIconTheme({ ...icons, urls: { 'img/ts.svg': 'data:ts', 'img/file.svg': 'data:file', 'img/dir.svg': null } })
  expect(['a.ts', 'a.d.ts', 'a.tsx', 'a.py'].map((n) => iconUrl(fileIcon(n)))).toEqual(['data:ts', 'data:ts', 'data:ts', 'data:file'])
  // A drawing that could not be read falls back to meicode's own.
  expect(folderIcon('src', false)).toBe('folder-src')
  expect(() => readIcons('a.json', '{"iconDefinitions":{"a":{"fontCharacter":"x"}},"file":"a"}')).toThrow('font')
})

test('snippets with several prefixes, lines and languages', () => {
  const text = '{ // comment\n"Log": {"prefix": ["l", "log"], "body": ["a", "b$0"], "scope": "javascript, typescriptreact"}, "Plain": {"prefix": "p", "body": "x"}, "Broken": 5, }'
  expect(readSnippets(text, 'vue')).toEqual([
    { name: 'Log', prefix: 'l', body: 'a\nb$0', languages: ['javascript', 'tsx'] },
    { name: 'Log', prefix: 'log', body: 'a\nb$0', languages: ['javascript', 'tsx'] },
    { name: 'Plain', prefix: 'p', body: 'x', languages: ['vue'] }
  ])
})

test('rules of a language', () => {
  const rules = readRules(JSON.stringify({
    comments: { lineComment: { comment: '#' }, blockComment: ['/*', '*/'] }, brackets: [['{', '}'], ['x']],
    autoClosingPairs: [['(', ')'], { open: '"', close: '"', notIn: ['string'] }, 5], wordPattern: '(bad', indentationRules: { increaseIndentPattern: '\\{$', decreaseIndentPattern: { pattern: '^\\}' } }
  }))
  expect(rules).toEqual({
    comments: { lineComment: '#', blockComment: ['/*', '*/'] }, brackets: [['{', '}']],
    autoClosingPairs: [{ open: '(', close: ')', notIn: [] }, { open: '"', close: '"', notIn: ['string'] }],
    indentationRules: { increaseIndentPattern: /\{$/, decreaseIndentPattern: /^\}/ }
  })
  expect(() => readGrammar('{"scopeName":"x"}')).toThrow('patterns')
})

test('files of added languages, without losing the ones meicode knows', () => {
  setExtraLanguages([{ id: 'blade', extensions: ['.blade.php'], filenames: [] }, { id: 'docker', extensions: [], filenames: ['Dockerfile'] }, { id: 'mine', extensions: ['.ts', '.vue'], filenames: [] }])
  expect(['a.blade.php', 'a.php', 'x/Dockerfile', 'a.ts', 'A.VUE', 'constructor'].map(languageForPath)).toEqual(['blade', 'php', 'docker', 'typescript', 'mine', 'plaintext'])
  expect(languageIds()).toEqual([...LANGUAGE_IDS, 'blade', 'docker', 'mine'])
})
