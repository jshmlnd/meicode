import { expect, test } from 'vitest'
import { iconFor, readIconTheme } from './iconTheme'

const icon = (path: string) => ({ iconPath: path })
const JSON_ = {
  iconDefinitions: {
    _file: icon('./icons/file.svg'), _folder: icon('../icons/folder.svg'), _open: icon('./icons/open.svg'), _root: icon('./icons/root.svg'), _rootOpen: icon('./icons/rootopen.svg'),
    ts: icon('./icons/ts.svg'), dts: icon('./icons/dts.svg'), json: icon('./icons/json.svg'), pkg: icon('./icons/pkg.svg'), src: icon('./icons/src.svg'), srcOpen: icon('./icons/srcopen.svg'),
    jsx: icon('./icons/jsx.svg'), py: icon('./icons/py.svg'), light: icon('./icons/light.svg'), out: icon('../../../out.svg'), font: { fontCharacter: '\\E001' }, js: icon('./icons/a.js')
  },
  file: '_file', folder: '_folder', folderExpanded: '_open', rootFolder: '_root', rootFolderExpanded: '_rootOpen',
  fileExtensions: { ts: 'ts', 'D.TS': 'dts', json: 'json', bad: 'nowhere', out: 'out', font: 'font', js: 'js' },
  fileNames: { 'Package.json': 'pkg', 'x.ts': 'nowhere', __proto__x: 'pkg' },
  folderNames: { src: 'src', only: 'src' },
  folderNamesExpanded: { src: 'srcOpen' },
  languageIds: { javascriptreact: 'jsx', python: 'py' },
  light: { fileExtensions: { ts: 'light' }, file: 'light' }
}
const theme = readIconTheme(JSON_, 'theme/dist/icons.json', false)
const file = (name: string, language = 'plaintext') => iconFor(theme, name, 'file', false, language)

test('files: by name, then the longest extension, then the language', () => {
  expect(file('package.JSON')).toBe('theme/dist/icons/pkg.svg')
  expect(file('a.d.ts')).toBe('theme/dist/icons/dts.svg')
  expect(file('a.b.TS')).toBe('theme/dist/icons/ts.svg')
  expect(file('.ts')).toBe('theme/dist/icons/ts.svg')
  expect(file('a.component', 'jsx')).toBe('theme/dist/icons/jsx.svg')
  expect(file('a.pyx', 'python')).toBe('theme/dist/icons/py.svg')
  expect(file('whatever')).toBe('theme/dist/icons/file.svg')
})

test('folders, open and closed, and the root', () => {
  const folder = (name: string, open: boolean, kind: 'folder' | 'root' = 'folder') => iconFor(theme, name, kind, open, 'plaintext')
  expect([folder('SRC', false), folder('src', true)]).toEqual(['theme/dist/icons/src.svg', 'theme/dist/icons/srcopen.svg'])
  expect([folder('x', false), folder('x', true)]).toEqual(['theme/icons/folder.svg', 'theme/dist/icons/open.svg'])
  expect(folder('only', true)).toBe('theme/dist/icons/src.svg')
  expect([folder('x', false, 'root'), folder('x', true, 'root')]).toEqual(['theme/dist/icons/root.svg', 'theme/dist/icons/rootopen.svg'])
})

test('what leads nowhere, outside or to a font counts as missing', () => {
  for (const name of ['a.bad', 'a.out', 'a.font', 'a.js', '__proto__', 'constructor', 'a.toString']) expect(file(name), name).toBe('theme/dist/icons/file.svg')
  expect(file('x.ts')).toBe('theme/dist/icons/ts.svg')
})

test('light windows have their own', () => {
  const light = readIconTheme(JSON_, 'theme/dist/icons.json', true)
  expect(iconFor(light, 'a.ts', 'file', false, 'x')).toBe('theme/dist/icons/light.svg')
  expect(iconFor(light, 'a.json', 'file', false, 'x')).toBe('theme/dist/icons/json.svg')
  expect(iconFor(light, 'a', 'file', false, 'x')).toBe('theme/dist/icons/light.svg')
})

test('a theme without folders, of fonts only, or of nonsense gives none', () => {
  const none = (json: unknown) => {
    const t = readIconTheme(json, 'a.json', false)
    return [iconFor(t, 'a.ts', 'file', false, 'typescript'), iconFor(t, 'src', 'folder', true, 'plaintext')]
  }
  expect(none({ iconDefinitions: { f: icon('f.svg') }, file: 'f' })).toEqual(['f.svg', null])
  for (const json of [
    null, 1, [], {}, { iconDefinitions: { f: { fontCharacter: 'x' } }, file: 'f', folder: 'f' },
    { iconDefinitions: 5, file: {}, fileExtensions: [], fileNames: { x: 1 }, folderNames: null, light: 'x' },
    { iconDefinitions: { f: null, g: { iconPath: 5 } }, file: 'f', folder: 'g', fileExtensions: { ts: 'g' } }
  ]) expect(none(json), JSON.stringify(json)).toEqual([null, null])
})

test('a large theme is fast', () => {
  const names = Array.from({ length: 1200 }, (_, i) => `i${i}`)
  const t = readIconTheme({
    iconDefinitions: Object.fromEntries(names.map((n) => [n, icon(`./${n}.svg`)])), file: 'i0',
    fileExtensions: Object.fromEntries(names.map((n) => [n, n])), fileNames: Object.fromEntries(names.map((n) => [`${n}.txt`, n]))
  }, 'a.json', false)
  const start = performance.now()
  for (let i = 0; i < 10_000; i++) iconFor(t, `a.b.i${i % 1200}`, 'file', false, 'plaintext')
  expect(performance.now() - start).toBeLessThan(200)
})
