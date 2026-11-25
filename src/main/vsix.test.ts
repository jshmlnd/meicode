import { strToU8, zipSync } from 'fflate'
import { expect, test } from 'vitest'
import { unpack } from './vsix'

const PACKAGE = { publisher: 'me', name: 'thing', version: '1.0.0', contributes: {} }
const vsix = (files: Record<string, string | Uint8Array>, json: unknown = PACKAGE) =>
  zipSync({
    ...(json ? { 'extension/package.json': strToU8(JSON.stringify(json)) } : {}),
    ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v]))
  })
const names = (files: Record<string, string>) => [...unpack(vsix(files)).files.keys()].sort()

test('only harmless files of the extension are taken', () => {
  expect(
    names({
      'extension.vsixmanifest': 'x', '[Content_Types].xml': 'x', 'other/a.json': 'x',
      'extension/themes/a.json': '{}', 'extension/b.JSONC': '', 'extension/c.tmLanguage': '', 'extension/d.tmTheme': '', 'extension/e.plist': '',
      'extension/f.code-snippets': '', 'extension/g.svg': '', 'extension/h.PNG': '', 'extension/i.gif': '', 'extension/readme.md': '',
      'extension/LICENSE': 'MIT', 'extension/LICENCE': '', 'extension/NOTICE': '', 'extension/k.txt': '',
      'extension/main.js': 'x', 'extension/x.exe': 'x', 'extension/x.node': 'x', 'extension/x.cmd': 'x', 'extension/x.html': 'x',
      'extension/x.json.exe': 'x', 'extension/bin': 'x', 'extension/license.bat': 'x', 'extension/x.woff': 'x'
    })
  ).toEqual(
    ['LICENCE', 'LICENSE', 'NOTICE', 'b.JSONC', 'c.tmLanguage', 'd.tmTheme', 'e.plist', 'f.code-snippets', 'g.svg', 'h.PNG', 'i.gif',
      'k.txt', 'package.json', 'readme.md', 'themes/a.json']
  )
})

test('a path that leaves is left out', () => {
  expect(
    names({
      'extension/../evil.json': 'x', 'extension/../../evil.json': 'x', '../evil.json': 'x', '/evil.json': 'x', 'C:/evil.json': 'x',
      'extension//evil.json': 'x', 'extension/C:/evil.json': 'x', 'extension/a.json:b.json': 'x', 'extension/nul.json': 'x', 'extension/a./b.json': 'x',
      'extension\\evil.json': 'x', 'extension/..\\..\\evil.json': 'x'
    }).filter((n) => n !== 'package.json')
  ).toEqual([])
})

test('the manifest and its translations are read', () => {
  const json = { ...PACKAGE, displayName: '%n%', contributes: { themes: [{ label: 'T', path: 't.json' }] } }
  const { manifest, files } = unpack(vsix({ 'extension/package.nls.json': '{"n": "Hi",}', 'extension/t.json': '{"a":1}' }, json))
  expect(manifest).toMatchObject({ id: 'me.thing', version: '1.0.0', name: 'Hi', loaded: ['1 color theme: T'] })
  expect(new TextDecoder().decode(files.get('t.json'))).toBe('{"a":1}')
  expect(unpack(vsix({ 'extension/package.nls.json': 'broken' }, json)).manifest.name).toBe('n')
})

test('what is no package is refused', () => {
  const NOT = 'This is not an extension package.'
  expect(() => unpack(strToU8('hello'))).toThrow(NOT)
  expect(() => unpack(new Uint8Array())).toThrow(NOT)
  expect(() => unpack(vsix({}).slice(0, 60))).toThrow(NOT)
  expect(() => unpack(vsix({ 'extension/a.json': '{}' }, null))).toThrow(NOT)
  expect(() => unpack(zipSync({ 'extension/package.json': strToU8('{broken') }))).toThrow(NOT)
  expect(() => unpack(vsix({}, { name: 'x' }))).toThrow('Not an extension.')
})

test('a package that would fill the disk is refused', () => {
  const many = Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [`extension/${i}.txt`, '']))
  expect(() => unpack(vsix(many))).toThrow('This package is too large.')
  // Says it is 400 MB, and is a few bytes.
  const zip = vsix({ 'extension/a.txt': 'x'.repeat(1000) })
  const view = new DataView(zip.buffer, zip.byteOffset)
  for (let i = 0; i < zip.length - 4; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 400_000_000, true)
  expect(() => unpack(zip)).toThrow('This package is too large.')
})

test('names that Windows takes for one: the last one wins; a file that is also a folder is refused', () => {
  const { files } = unpack(vsix({ 'extension/A.json': '1', 'extension/a.json': '2' }))
  expect([...files].filter(([n]) => n !== 'package.json').map(([n, b]) => [n, new TextDecoder().decode(b)])).toEqual([['a.json', '2']])
  expect(() => unpack(vsix({ 'extension/x.json': '1', 'extension/X.json/y.json': '2' }))).toThrow('This package is damaged.')
  expect(names({ 'extension/d.json/': '', 'extension/d.json/e.json': '1' })).toEqual(['d.json/e.json', 'package.json'])
})

const headers = (zip: Uint8Array) => {
  const view = new DataView(zip.buffer, zip.byteOffset)
  return Array.from({ length: zip.length - 4 }, (_, i) => i).filter((i) => view.getUint32(i, true) === 0x02014b50)
}

test('sizes that are lies do not keep meicode busy', () => {
  const zip = vsix({ 'extension/a.txt': new Uint8Array(100_000_000) })
  new DataView(zip.buffer, zip.byteOffset).setUint32(headers(zip)[1]! + 24, 10, true)
  const start = performance.now()
  expect(() => unpack(zip)).toThrow('This package is damaged.')
  expect(performance.now() - start).toBeLessThan(500)
})

test('entries that share their data are refused', () => {
  const zip = vsix({ 'extension/a.txt': new Uint8Array(20_000_000) })
  const at = headers(zip)[1]!
  const one = zip.slice(at, at + 46 + 'extension/a.txt'.length)
  const end = zip.slice(at + one.length)
  const copies = Array.from({ length: 10 }, (_, i) => {
    const copy = one.slice()
    copy.set(strToU8(String(i).padStart(3, '0')), 46 + 'extension/'.length)
    return copy
  }).map((c) => (c.set(strToU8('.txt'), c.length - 4), c))
  const bomb = new Uint8Array([...zip.slice(0, at), ...copies.flatMap((c) => [...c]), ...end])
  const view = new DataView(bomb.buffer)
  const eocd = bomb.length - 22
  view.setUint16(eocd + 8, 11, true)
  view.setUint16(eocd + 10, 11, true)
  view.setUint32(eocd + 12, eocd - view.getUint32(eocd + 16, true), true)
  const start = performance.now()
  expect(() => unpack(bomb)).toThrow('This package is damaged.')
  expect(performance.now() - start).toBeLessThan(1000)
})

test('a manifest of megabytes is refused', () => {
  expect(() => unpack(vsix({}, { ...PACKAGE, description: 'x'.repeat(6_000_000) }))).toThrow('This package is too large.')
  expect(() => unpack(vsix({ 'extension/package.nls.json': `{"a":"${'x'.repeat(6_000_000)}"}` }))).toThrow('This package is too large.')
})

test('stored and packed files, a comment at the end, and broken offsets', () => {
  const packed = zipSync({ 'extension/package.json': strToU8(JSON.stringify(PACKAGE)), 'extension/a.txt': [strToU8('stored'), { level: 0 }], 'extension/b.txt': strToU8('packed'.repeat(100)) }, { comment: 'hello' })
  const { files } = unpack(packed)
  expect([...files].slice(1).map(([n, b]) => [n, new TextDecoder().decode(b)])).toEqual([['a.txt', 'stored'], ['b.txt', 'packed'.repeat(100)]])
  for (const field of [42, 20, 28]) {
    const broken = packed.slice()
    new DataView(broken.buffer).setUint32(headers(broken)[0]! + field, 0x7fffffff, true)
    expect(() => unpack(broken), String(field)).toThrow()
  }
})
