import { expect, test } from 'vitest'
import recorded from './manifests.fixture.json'
import { ownLanguage, readManifest, safePath } from './manifest'

const base = { publisher: 'me', name: 'thing', version: '1.0.0' }
const read = (contributes: unknown, rest: object = {}) => readManifest({ ...base, ...rest, contributes })

test('a path stays inside its extension', () => {
  for (const [given, safe] of [
    ['./a', 'a'], ['a\\b', 'a/b'], ['a/./b', 'a/b'], ['a/../b', 'b'], ['themes/../icons/x y.svg', 'icons/x y.svg'], ['.hidden/a', '.hidden/a']
  ]) {
    expect(safePath(given!), given).toBe(safe)
  }
  const bad = [
    '../a', '/a', '\\a', '//host/a', 'C:/a', 'a/../../b', '..', '.', '', 'a:b', 'con', 'NUL.json', 'x/aux', 'com1.txt', 'lpt9', 'nul .json',
    'a./b', 'a /b', 'a/b.', 'a\0b', 'a\nb', 'a*', 'a?', 'a|b', 'a<b', 'a"b', 'a'.repeat(300)
  ]
  for (const path of bad) expect(safePath(path), JSON.stringify(path)).toBeNull()
  for (const path of [null, undefined, 1, {}, ['a']]) expect(safePath(path as never)).toBeNull()
})

test('every recorded extension is read', () => {
  for (const [id, json] of Object.entries(recorded)) {
    const m = readManifest(json)
    expect(m.id.toLowerCase(), id).toBe(id.toLowerCase())
    expect(m.version, id).toMatch(/^\d/)
    expect(m.name, id).not.toContain('%')
    expect(m.loaded.length + m.ignored.length, id).toBeGreaterThan(0)
  }
})

const of = (id: keyof typeof recorded) => readManifest(recorded[id])

test('what is used and what is ignored, of real extensions', () => {
  const dracula = of('dracula-theme.theme-dracula')
  expect(dracula.uses.themes.map((t) => t.uiTheme)).toContain('vs-dark')
  expect(dracula.loaded.join()).toMatch(/^\d color themes: Dracula/)
  expect(of('PKief.material-icon-theme').loaded.join()).toContain('1 icon theme: ')
  expect(of('PKief.material-icon-theme').ignored).toEqual(expect.arrayContaining(['its program', 'commands', 'configuration']))
  expect(of('dsznajder.es7-react-js-snippets').loaded.join()).toContain('snippets for javascript')
  expect(of('dsznajder.es7-react-js-snippets').loaded.join()).toContain('jsx')
  const svelte = of('svelte.svelte-vscode')
  expect(svelte.uses.languages.find((l) => l.id === 'svelte')?.extensions).toEqual(['svelte'])
  expect(svelte.loaded.join()).toMatch(/grammars for .*svelte/)
  expect(of('golang.Go').ignored.join()).toContain('its program')
  expect(of('ms-python.python').uses.grammars.filter((g) => g.language === 'python')).toEqual([])
})

test('labels come from the translations', () => {
  const m = readManifest(
    { ...base, displayName: '%name%', description: '%gone%', contributes: { themes: [{ label: '%dark%', uiTheme: 'vs', path: 't.json' }] } },
    { name: 'A Thing', dark: { message: 'Night' } }
  )
  expect(m).toMatchObject({ name: 'A Thing', description: 'gone', uses: { themes: [{ label: 'Night', uiTheme: 'vs', path: 't.json' }] } })
  expect(m.loaded).toEqual(['1 color theme: Night'])
})

test('a language of VS Code gets its name here', () => {
  expect(['javascriptreact', 'typescriptreact', 'vue'].map(ownLanguage)).toEqual(['jsx', 'tsx', 'vue'])
  const m = read({ snippets: [{ language: 'javascriptreact', path: './s.json' }, { path: 'x.json' }, { language: 'typescriptreact', path: 'a.code-snippets' }] })
  expect(m.uses.snippets).toEqual([{ language: 'jsx', path: 's.json' }, { language: 'tsx', path: 'a.code-snippets' }])
  expect(m.loaded).toEqual(['snippets for jsx, tsx'])
  expect(m.ignored).toEqual(['1 entry of snippets that cannot be used'])
})

test('built-in languages keep their grammar and rules, and may get more file types', () => {
  const m = read({
    languages: [
      { id: 'python', extensions: ['.rpy'], configuration: './l.json' },
      { id: 'vue', aliases: ['Vue'], extensions: ['.vue', '.VUE', 7, 'x/y', '.d.vue'], filenames: ['Vuefile', 'a/b'], configuration: './v.json' },
      { id: 'go' }
    ],
    grammars: [
      { language: 'python', scopeName: 'source.python', path: './p.json' },
      { language: 'vue', scopeName: 'source.vue', path: './v.tmLanguage' },
      { scopeName: 'vue.inject', path: './i.json', injectTo: ['source.ts', 3] },
      { scopeName: 'vue.part', path: './q.json' }
    ]
  })
  expect(m.uses.languages).toEqual([
    { id: 'python', extensions: ['rpy'], filenames: [] },
    { id: 'vue', extensions: ['vue', 'd.vue'], filenames: ['vuefile'], configuration: 'v.json' },
    { id: 'go', extensions: [], filenames: [] }
  ])
  expect(m.uses.grammars).toEqual([
    { language: 'vue', scopeName: 'source.vue', path: 'v.tmLanguage' },
    { scopeName: 'vue.inject', path: 'i.json', injectTo: ['source.ts'] },
    { scopeName: 'vue.part', path: 'q.json' }
  ])
  expect(m.loaded).toEqual(['languages: Vue', 'more file types for python', 'grammars for vue', 'grammars inside source.ts', '1 grammar that others use'])
  expect(m.ignored).toEqual(['rules for python (built in)', 'grammar for python (built in)'])
})

test('programs, settings and other extensions are ignored, and said so', () => {
  const m = read({ commands: [], configuration: {} }, { main: './x.js', extensionPack: ['a.b'], extensionDependencies: [] })
  expect(m.loaded).toEqual([])
  expect(m.ignored).toEqual(['commands', 'configuration', 'its program', 'other extensions it needs'])
  expect(read({}, { browser: 'x.js' }).ignored).toEqual(['its program'])
})

test('files that are not data are not used', () => {
  const m = read({
    themes: [{ label: 'A', path: '../a.json' }, { label: 'B', path: 'b.js' }, { label: 'C', path: 'c.json' }, { path: 'd.tmTheme', id: 'D' }, { label: 'E' }],
    iconThemes: [{ id: 'i', path: 'i.json' }, { label: 'no id', path: 'i.json' }]
  })
  expect(m.uses.themes).toEqual([
    { label: 'C', uiTheme: 'vs-dark', path: 'c.json' }, { label: 'D', uiTheme: 'vs-dark', path: 'd.tmTheme' }
  ])
  expect(m.uses.iconThemes).toEqual([{ id: 'i', label: 'i', path: 'i.json' }])
  expect(m.ignored).toEqual(['3 entries of themes that cannot be used', '1 entry of iconThemes that cannot be used'])
})

test('wrong types are dropped, not thrown', () => {
  for (const wrong of [null, 1, 'x', [], [null], [1], ['a'], [[]], {}, [{}], [{ path: 1, label: {}, language: [], scopeName: 2, id: null }]]) {
    const m = read({ themes: wrong, iconThemes: wrong, snippets: wrong, grammars: wrong, languages: wrong })
    expect(Object.values(m.uses).flat(), JSON.stringify(wrong)).toEqual([])
  }
  for (const wrong of [null, 1, 'x', []]) expect(read(wrong).uses.themes).toEqual([])
  expect(readManifest({ ...base, displayName: 5, description: {}, license: [] }, 'x')).toMatchObject({ name: 'thing', description: '' })
})

test('something that is no extension is refused', () => {
  const bad = [
    null, 1, 'x', [], {}, { ...base, name: undefined }, { ...base, publisher: 3 }, { ...base, publisher: '../x' }, { ...base, name: 'a.b' },
    { ...base, name: 'a/b' }, { ...base, name: '' }, { ...base, version: '../1' }, { ...base, version: '1/2' }, { ...base, version: undefined },
    { ...base, version: '..' }, { ...base, name: 'x'.repeat(200) }
  ]
  for (const json of bad) expect(() => readManifest(json), JSON.stringify(json)).toThrow('Not an extension.')
})

test('there is an end to how much one extension brings', () => {
  const themes = Array.from({ length: 10_000 }, (_, i) => ({ label: `T${i}`, path: 't.json' }))
  const m = read({ themes }, { displayName: 'x'.repeat(5000), description: 'y'.repeat(5000) })
  expect(m.uses.themes).toHaveLength(500)
  expect(m.name.length).toBeLessThanOrEqual(200)
  expect(m.description.length).toBeLessThanOrEqual(1000)
  expect(m.loaded.join().length).toBeLessThan(1000)
})

test('names that every object has are no names of languages or scopes', () => {
  for (const name of ['__proto__', 'constructor', 'toString']) {
    const m = read({
      languages: [{ id: name, extensions: ['.x'] }], snippets: [{ language: name, path: 's.json' }],
      grammars: [{ scopeName: name, path: 'g.json' }, { scopeName: 'a', language: name, path: 'g.json' }, { scopeName: 'b', path: 'g.json', injectTo: [name] }]
    })
    expect([m.uses.languages, m.uses.snippets, m.uses.grammars], name).toEqual([[], [], [{ scopeName: 'b', path: 'g.json' }]])
  }
})
