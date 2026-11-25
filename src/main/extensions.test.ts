import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { expect, test } from 'vitest'
import { Extensions } from './extensions'
import { Store } from './store'
import { put, tempFolder } from './testing'

const pack = (version = '1.0.0', files: Record<string, string> = {}, name = 'Thing') =>
  zipSync(
    Object.fromEntries(
      Object.entries({ 'package.json': JSON.stringify({ publisher: 'Me', name, version, contributes: { themes: [{ label: 'T', path: 't.json' }] } }), 't.json': '{}', ...files })
        .map(([path, text]) => [`extension/${path}`, strToU8(text)])
    )
  )

function setup(download: (id: string) => Uint8Array | Promise<Uint8Array> = () => pack(), latest: (id: string) => Promise<string> = async () => '1.0.0') {
  const root = tempFolder()
  const dir = join(root, 'extensions')
  const db = join(root, 'db')
  const open = () => new Extensions(dir, new Store(db), { download: async (id: string) => download(id), latest } as never)
  return { dir, open, ext: open(), on: () => readdirSync(dir).sort() }
}
const ids = (e: Extensions) => e.list().map((m) => `${m.id}@${m.version}`)

test('nothing is installed at first', () => {
  expect(setup().ext.list()).toEqual([])
})

test('install, list and read', async () => {
  const { ext, dir, on, open } = setup()
  await ext.install('me.thing')
  expect(on()).toEqual(['me.thing-1.0.0'])
  expect(existsSync(join(dir, 'me.thing-1.0.0', 't.json'))).toBe(true)
  expect(ext.list()).toMatchObject([{ id: 'Me.Thing', version: '1.0.0', enabled: true, loaded: ['1 color theme: T'] }])
  expect(ext.file('me.thing', 't.json')).toBe('{}')
  expect(ids(open())).toEqual(['Me.Thing@1.0.0'])
})

test('an update takes the place of the old version, also the same one again', async () => {
  let version = '1.9.0'
  const { ext, on, dir } = setup(() => pack(version))
  await ext.install('me.thing')
  version = '1.10.0'
  await ext.install('me.thing')
  expect(on()).toEqual(['me.thing-1.10.0'])
  writeFileSync(join(dir, 'me.thing-1.10.0', 't.json'), 'changed')
  await ext.install('me.thing')
  expect(on()).toEqual(['me.thing-1.10.0'])
  expect(ext.file('me.thing', 't.json')).toBe('{}')
})

test('of two versions left by a crash, the newer one counts, and both go', async () => {
  const { ext, dir, on } = setup()
  for (const v of ['1.9.0', '1.10.0']) put(dir, { [`me.thing-${v}/package.json`]: JSON.stringify({ publisher: 'me', name: 'thing', version: v }) })
  mkdirSync(join(dir, '.new-x'))
  expect(ids(ext)).toEqual(['me.thing@1.10.0'])
  await ext.uninstall('me.thing')
  expect(on()).toEqual(['.new-x'])
})

test('disabling survives a restart, and uninstalling forgets it', async () => {
  const { ext, open } = setup()
  await ext.install('me.thing')
  ext.setEnabled('ME.THING', false)
  expect(open().list()[0]!.enabled).toBe(false)
  ext.setEnabled('me.thing', true)
  expect(open().list()[0]!.enabled).toBe(true)
  ext.setEnabled('me.thing', false)
  await ext.uninstall('me.thing')
  expect(ext.list()).toEqual([])
  await ext.install('me.thing')
  expect(ext.list()[0]!.enabled).toBe(true)
  expect(() => ext.setEnabled('a.b', false)).toThrow('is not installed')
  await expect(ext.uninstall('a.b')).rejects.toThrow('is not installed')
})

test('a failed install leaves what was there', async () => {
  let give: () => Uint8Array | Promise<Uint8Array> = () => pack('1.0.0')
  const { ext, on } = setup(() => give())
  await ext.install('me.thing')
  for (const bad of [() => strToU8('nope'), () => Promise.reject(new Error('no net')), () => pack('2.0.0', { 'x.json': '', 'x.json/y.json': '' })]) {
    give = bad
    await expect(ext.install('me.thing')).rejects.toThrow()
    expect(on()).toEqual(['me.thing-1.0.0'])
  }
  give = () => pack('2.0.0', {}, 'other')
  await expect(ext.install('me.thing')).rejects.toThrow('This package is Me.other, not me.thing.')
  expect(on()).toEqual(['me.thing-1.0.0'])
})

test('what would bring nothing is not installed', async () => {
  const { ext, on } = setup()
  await expect(ext.add(pack('1.0.0', { 'package.json': '{"publisher":"a","name":"b","version":"1.0.0","main":"x.js"}' }))).rejects.toThrow('meicode can use nothing of this extension.')
  expect(() => on()).toThrow()
})

test('a package from a file needs no name', async () => {
  const { ext } = setup()
  await ext.add(pack('3.0.0'))
  expect(ids(ext)).toEqual(['Me.Thing@3.0.0'])
})

test('two installs at once end with one', async () => {
  let n = 0
  const { ext, on } = setup(() => pack(`1.0.${n++}`))
  await Promise.all([ext.install('me.thing'), ext.install('me.thing'), ext.uninstall('x.y').catch(() => {}), ext.install('me.thing')])
  expect(on()).toEqual(['me.thing-1.0.2'])
})

test('a damaged folder is listed and can be removed', async () => {
  const { ext, dir, on } = setup()
  put(dir, { 'a.b-1.0.0/package.json': '{broken', 'c.d-1.0.0/x.json': '{}', 'e.f-9.0.0/package.json': JSON.stringify({ publisher: 'e', name: 'other', version: '9.0.0' }) })
  writeFileSync(join(dir, 'file'), '')
  expect(ext.list().map((m) => [m.id, m.loaded, m.ignored])).toEqual([
    ['a.b-1.0.0', [], ['It is damaged.']], ['c.d-1.0.0', [], ['It is damaged.']], ['e.f-9.0.0', [], ['It is damaged.']]
  ])
  await ext.uninstall('a.b-1.0.0')
  expect(on()).toEqual(['c.d-1.0.0', 'e.f-9.0.0', 'file'])
})

test('a file is only read from inside its extension', async () => {
  const { ext, dir } = setup(() => pack('1.0.0', { 'big.json': 'x'.repeat(10_000_001), 'sub/a.json': '1' }))
  await ext.install('me.thing')
  put(dir, { 'secret.json': 's', 'x.y-1.0.0/package.json': JSON.stringify({ publisher: 'x', name: 'y', version: '1.0.0' }) })
  execFileSync('cmd', ['/c', 'mklink', '/J', join(dir, 'me.thing-1.0.0', 'link'), join(dir, 'x.y-1.0.0')], { stdio: 'pipe' })
  expect(ext.file('me.thing', './sub/../sub/a.json')).toBe('1')
  for (const path of ['../secret.json', '../x.y-1.0.0/package.json', 'link/package.json', '/t.json', 'C:/t.json', 't.json:x', 'gone.json', 'sub', '', 7]) {
    expect(() => ext.file('me.thing', path as string), String(path)).toThrow()
  }
  expect(() => ext.file('me.thing', 'big.json')).toThrow('too large')
  expect(() => ext.file('no.one', 't.json')).toThrow('is not installed')
  expect(() => ext.file('../x', 't.json')).toThrow('is not installed')
})

test('only pictures are given as pictures', async () => {
  const { ext } = setup(() => pack('1.0.0', { 'a.svg': '<svg/>', 'b.PNG': 'p', 'big.svg': 'x'.repeat(1_000_001) }))
  await ext.install('me.thing')
  expect(ext.picture('me.thing', 'a.svg')).toBe(`data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`)
  expect(ext.picture('me.thing', 'b.PNG')).toMatch(/^data:image\/png;base64,/)
  for (const path of ['t.json', 'package.json', 'big.svg', '../a.svg', 'gone.svg']) expect(() => ext.picture('me.thing', path), path).toThrow()
})

test('updates: only newer ones, and those Open VSX does not know are left out', async () => {
  const versions: Record<string, () => Promise<string>> = {
    'me.thing': async () => '1.10.0', 'a.old': async () => '0.9.0', 'a.same': async () => '1.0.0', 'a.gone': () => Promise.reject(new Error('Open VSX does not have it.'))
  }
  const { ext, dir } = setup(() => pack('1.9.0'), (id) => versions[id.toLowerCase()]!())
  await ext.install('me.thing')
  for (const name of ['old', 'same', 'gone']) put(dir, { [`a.${name}-1.0.0/package.json`]: JSON.stringify({ publisher: 'a', name, version: '1.0.0' }) })
  put(dir, { 'broken-1/x.json': '' })
  expect(await ext.updates()).toEqual({ 'Me.Thing': '1.10.0' })
  versions['a.same'] = () => Promise.reject(new Error('Could not reach Open VSX.'))
  await expect(ext.updates()).rejects.toThrow('Could not reach Open VSX.')
})

test('started without extensions, there are none', async () => {
  const { dir } = setup()
  put(dir, { 'me.thing-1.0.0/package.json': JSON.stringify({ publisher: 'me', name: 'thing', version: '1.0.0' }) })
  const off = new Extensions(dir, new Store(':memory:'), {} as never, true)
  expect(() => off.list()).toThrow('meicode was started with --no-extensions.')
  expect(readFileSync(join(dir, 'me.thing-1.0.0', 'package.json'), 'utf8')).toContain('thing')
})

test('hundreds of pictures are quick, whatever else is installed', async () => {
  const { ext, dir } = setup(() => pack('1.0.0', { 'a.svg': '<svg/>' }))
  await ext.install('me.thing')
  const commands = Array.from({ length: 2000 }, (_, i) => ({ command: `c${i}`, title: `Title ${i}`, category: 'x'.repeat(40) }))
  for (let i = 0; i < 10; i++) {
    put(dir, { [`a.b${i}-1.0.0/package.json`]: JSON.stringify({ publisher: 'a', name: `b${i}`, version: '1.0.0', contributes: { commands, themes: [{ label: 'T', path: 't.json' }] } }) })
  }
  ext.list()
  const start = performance.now()
  for (let i = 0; i < 300; i++) ext.picture('me.thing', 'a.svg')
  // Without the cache it takes 10 seconds; a busy computer needs some room.
  expect(performance.now() - start).toBeLessThan(5000)
})

test('an update counts even when the old version cannot be removed yet', async () => {
  let version = '1.0.0'
  const { ext, dir, on } = setup(() => pack(version))
  await ext.install('me.thing')
  const open = openSync(join(dir, 'me.thing-1.0.0', 't.json'), 'r')
  version = '2.0.0'
  await ext.install('me.thing')
  closeSync(open)
  expect(ids(ext)).toEqual(['Me.Thing@2.0.0'])
  await ext.uninstall('me.thing')
  expect(on()).toEqual([])
})
