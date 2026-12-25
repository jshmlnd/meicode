import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { describe as read, keep } from './extensions'
import { makeZip } from './testing'
import { unzip, unzipTo } from './unzip'

vi.mock('electron', () => ({ app: {}, net: {}, ipcMain: {} }))
vi.mock('./ipc', () => ({ handle: () => {} }))
vi.mock('./windows', () => ({}))

const all = () => true
const names = (zip: Buffer) => [...unzip(zip, all, 1000)].map(([n, b]) => [n, b.toString()])

test('unpacks stored and packed files', () => {
  expect(names(makeZip({ 'a.txt': 'x'.repeat(50), 'd/é.txt': '', 'raw.bin': 'raw' }))).toEqual([['a.txt', 'x'.repeat(50)], ['d/é.txt', ''], ['raw.bin', 'raw']])
})

test('damage and bombs are refused', () => {
  const zip = makeZip({ 'a.txt': 'x'.repeat(500) })
  expect(() => names(Buffer.from('nothing here, really, no zip'))).toThrow('damaged')
  expect(() => [...unzip(zip, all, 499)]).toThrow('too large')
  // It claims to be small.
  const at = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  zip.writeUInt32LE(10, at + 24)
  expect(() => names(zip)).toThrow()
})

test('no name leads out of the folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meicode-zip-'))
  await unzipTo(dir, makeZip({ 'in/ok.txt': 'ok' }), (n) => n, 1000)
  expect(readFileSync(join(dir, 'in/ok.txt'), 'utf8')).toBe('ok')
  for (const bad of ['../out.txt', 'a/../../out.txt', 'C:/out.txt', '..\\out.txt', 'a.txt:stream']) {
    await expect(unzipTo(dir, makeZip({ [bad]: 'x' }), (n) => n, 1000)).rejects.toThrow('outside')
  }
})

test('an extension’s program is never kept', () => {
  expect(['extension/out/main.js', 'extension/node_modules/a/package.json', 'extension/x.exe', 'extension/a.node', 'extension/LICENSE.js', '[Content_Types].xml', 'extension/run.ps1'].map(keep)).toEqual(Array(7).fill(null))
  expect(['extension/package.json', 'extension/themes/a.tmTheme', 'extension/icons/b.svg', 'extension/LICENSE'].map(keep)).toEqual(['package.json', 'themes/a.tmTheme', 'icons/b.svg', 'LICENSE'])
})

test('what an extension offers is read from its manifest', () => {
  const found = read({
    publisher: 'Me', name: 'Thing', version: '1.0.0', displayName: '%name%', main: './out/x.js',
    contributes: { themes: [{ label: '%dark%', uiTheme: 'vs', path: './t/a.json' }, { label: 'no path' }, 5], languages: [{ id: 'vue', extensions: ['.vue', 1] }], commands: [] }
  }, { name: 'The Thing', dark: { message: 'Night' } })
  expect(found).toMatchObject({
    id: 'me.thing', name: 'The Thing', ignored: true,
    themes: [{ label: 'Night', path: 't/a.json', light: true }],
    languages: [{ id: 'vue', extensions: ['.vue'], filenames: [], configuration: null }]
  })
  expect(read(null, null)).toBeNull()
  expect(read({ publisher: 'a', name: 'b' }, null)).toMatchObject({ id: 'a.b', name: 'b', themes: [], ignored: false })
})
