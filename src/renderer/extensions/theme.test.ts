// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import catppuccin from '@shikijs/themes/catppuccin-latte'
import dracula from '@shikijs/themes/dracula'
import githubLight from '@shikijs/themes/github-light-default'
import oneDark from '@shikijs/themes/one-dark-pro'
import slack from '@shikijs/themes/slack-ochin'
import solarized from '@shikijs/themes/solarized-light'
import { expect, test } from 'vitest'
import { contrast, readTheme, terminalColors, type Theme, windowColors } from './theme'

const reader = (files: Record<string, string>) => async (path: string) => {
  if (!(path in files)) throw new Error(`${path} is missing`)
  return files[path]!
}
const read = (files: Record<string, unknown>, uiTheme: 'vs' | 'vs-dark' | 'hc-black' = 'vs-dark') =>
  readTheme(reader(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]))), 'themes/a.json', uiTheme)
const theme = (colors: Record<string, string>, type: 'light' | 'dark' = 'dark'): Theme => ({ base: type === 'light' ? 'vs' : 'vs-dark', type, colors, tokenColors: [], problems: [] })

test('colors and rules, from JSON with comments', async () => {
  const t = await read({
    'themes/a.json': `{ // note
      "colors": { "editor.background": "#124", "x": "#12345678", "y": "red", "z": null, "w": "rgb(1,2,3)", "v": "#12", "u": "#abcd" },
      "tokenColors": [
        { "scope": "comment, string.x ,", "settings": { "foreground": "#FF0000", "fontStyle": "italic  bold" } },
        { "scope": ["a", 3, "b"], "settings": { "fontStyle": "" } },
        { "settings": { "foreground": "#00f" } },
      ],
    }`
  })
  expect(t).toEqual({
    base: 'vs-dark',
    type: 'dark',
    colors: { 'editor.background': '#112244', x: '#12345678', u: '#aabbccdd' },
    tokenColors: [
      { scope: ['comment', 'string.x'], settings: { foreground: '#ff0000', fontStyle: 'italic bold' } },
      { scope: ['a', 'b'], settings: { fontStyle: '' } },
      { settings: { foreground: '#0000ff' } }
    ],
    problems: []
  })
  expect((await read({ 'themes/a.json': {} }, 'vs')).type).toBe('light')
  expect(await read({ 'themes/a.json': {} }, 'hc-black')).toMatchObject({ base: 'hc-black', type: 'dark' })
})

test('include, and rules in a file of their own', async () => {
  const t = await read({
    'themes/a.json': { include: './base.json', colors: { b: '#222222' }, tokenColors: [{ scope: 'two', settings: { foreground: '#222222' } }] },
    'themes/base.json': { colors: { a: '#111111', b: '#111111' }, tokenColors: '../tokens/t.tmTheme' },
    'tokens/t.tmTheme': `<plist><dict><key>settings</key><array>
      <dict><key>settings</key><dict><key>background</key><string>#333333</string><key>foreground</key><string>#eeeeee</string><key>caret</key><string>#ff0000</string></dict></dict>
      <dict><key>scope</key><string>one</string><key>settings</key><dict><key>foreground</key><string>#111111</string></dict></dict>
    </array></dict></plist>`
  })
  expect(t.colors).toEqual({ 'editor.background': '#333333', 'editor.foreground': '#eeeeee', 'editorCursor.foreground': '#ff0000', a: '#111111', b: '#222222' })
  expect(t.tokenColors.map((r) => r.scope)).toEqual([undefined, ['one'], ['two']])
  expect(t.problems).toEqual([])
})

test('what is missing or goes in circles is said, and the rest is used', async () => {
  const missing = await read({ 'themes/a.json': { include: 'gone.json', colors: { a: '#111111' }, tokenColors: '../../out.json' } })
  expect(missing.colors).toEqual({ a: '#111111' })
  expect(missing.problems).toEqual(['themes/gone.json is missing', '../../out.json is not a file of it.'])
  const circle = await read({ 'themes/a.json': { include: 'b.json', colors: { a: '#111111' } }, 'themes/b.json': { include: 'a.json', colors: { b: '#222222' } } })
  expect(circle.colors).toEqual({ a: '#111111', b: '#222222' })
  expect(circle.problems).toHaveLength(1)
  await expect(read({})).rejects.toThrow('themes/a.json is missing')
  await expect(read({ 'themes/a.json': '{broken' })).rejects.toThrow()
})

test('wrong types are dropped', async () => {
  for (const wrong of [null, 1, 'x', [], [null, 1, [], 'x', {}, { scope: 'a' }, { scope: 'a', settings: 'x' }, { scope: {}, settings: { foreground: 5, fontStyle: [] } }], { a: 1 }]) {
    const t = await read({ 'themes/a.json': { colors: wrong, tokenColors: wrong, include: typeof wrong === 'string' ? 5 : wrong } })
    expect(t.colors).toEqual({})
    expect(t.tokenColors).toEqual([])
  }
  for (const text of ['null', '[]', '1', '"x"']) expect((await read({ 'themes/a.json': text })).colors).toEqual({})
})

test('a theme of thousands of rules is read', async () => {
  const tokenColors = Array.from({ length: 5000 }, (_, i) => ({ scope: `s${i}`, settings: { foreground: '#123456' } }))
  expect((await read({ 'themes/a.json': { tokenColors } })).tokenColors).toHaveLength(5000)
})

test('contrast', () => {
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21)
  expect(contrast('#ffffff', '#ffffff')).toBe(1)
  expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 1)
})

const known = Object.fromEntries([dracula, oneDark, catppuccin, githubLight, solarized, slack].map((t) => [t.name!, t]))
const asTheme = (t: typeof dracula) => readTheme(async () => JSON.stringify(t), 'a.json', t.type === 'light' ? 'vs' : 'vs-dark')

test.each(Object.keys(known))('%s is readable', async (name) => {
  const v = windowColors(await asTheme(known[name]!))
  for (const color of Object.values(v)) expect(color).toMatch(/^#[0-9a-f]{6}$/)
  for (const [text, backs] of [['--on-accent', ['--accent']], ['--fg', ['--bg', '--bg-side', '--bg-raised']], ['--fg-strong', ['--bg', '--bg-side', '--bg-active']], ['--accent-text', ['--bg', '--bg-side']]] as const) {
    for (const back of backs) expect(contrast(v[text]!, v[back]!), `${text} on ${back}`).toBeGreaterThanOrEqual(4.5)
  }
  expect(contrast(v['--fg-muted']!, v['--bg-side']!)).toBeGreaterThanOrEqual(3)
})

test('an empty theme is meicode itself, or its light form', () => {
  const css = readFileSync(join(import.meta.dirname, '../styles.css'), 'utf8')
  const dark = windowColors(theme({}))
  for (const [name, color] of Object.entries(dark)) expect(css, name).toContain(`${name}: ${color};`)
  expect(Object.keys(dark)).toHaveLength(16)
  const light = windowColors(theme({}, 'light'))
  expect(light).toMatchObject({ '--bg': '#ffffff', '--fg': '#333333', '--accent': '#005fb8', '--on-accent': '#ffffff' })
  expect(Object.keys(light)).toEqual(Object.keys(dark))
})

test('the first color that exists is taken, and transparency is laid over the background', () => {
  const v = windowColors(theme({ 'editor.background': '#000000', 'dropdown.background': '#101010', 'list.hoverBackground': '#ffffff40', focusBorder: '#ff0000', 'sideBar.background': '#ffffff00' }))
  expect(v).toMatchObject({ '--bg': '#000000', '--bg-side': '#000000', '--bg-raised': '#101010', '--bg-hover': '#404040', '--accent': '#ff0000' })
})

test('text that cannot be read turns black or white', () => {
  const v = windowColors(theme({ 'editor.background': '#ffffff', foreground: '#fefefe', 'list.activeSelectionForeground': '#ffffff', 'button.background': '#ffff00', 'button.foreground': '#ffffff', 'textLink.foreground': '#eeeeee' }, 'light'))
  expect(v).toMatchObject({ '--fg': '#000000', '--fg-strong': '#000000', '--on-accent': '#000000', '--accent-text': '#000000' })
})

test('terminal colors', () => {
  expect(terminalColors(theme({ 'terminal.ansiRed': '#ff0000', 'terminal.ansiBrightBlue': '#0000ff', 'terminal.background': '#010203', 'terminal.foreground': '#eeeeee', 'terminalCursor.foreground': '#00ff00', 'terminal.selectionBackground': '#ffffff40' }))).toMatchObject({
    background: '#010203', foreground: '#eeeeee', cursor: '#00ff00', selectionBackground: '#ffffff40', red: '#ff0000', brightBlue: '#0000ff'
  })
  expect(terminalColors(null)).toEqual({ background: '#1e1c1e', foreground: '#cccccc', cursor: '#ff2990' })
  const light = terminalColors(theme({}, 'light'))
  expect(light.background).toBe('#ffffff')
  for (const name of ['foreground', 'yellow', 'white', 'brightWhite', 'brightYellow', 'green'] as const) expect(contrast(light[name]!, '#ffffff'), name).toBeGreaterThan(2)
})

test('parts as light as the editor is dark, or the other way round, take its color', async () => {
  for (const [editor, side, uiTheme] of [['#ffffff', '#252526', 'vs'], ['#ffffff', '#252526', 'vs-dark'], ['#101010', '#fafafa', 'vs-dark'], ['#101010', '#fafafa', 'vs'], ['#777777', '#000000', 'vs-dark']] as const) {
    const t = await readTheme(async () => JSON.stringify({ colors: { 'editor.background': editor, 'sideBar.background': side, 'editorWidget.background': side, 'list.hoverBackground': side, 'list.inactiveSelectionBackground': side } }), 'a.json', uiTheme)
    expect(t.type, `${editor} ${uiTheme}`).toBe(editor === '#ffffff' ? 'light' : editor === '#101010' ? 'dark' : t.type)
    const v = windowColors(t)
    for (const back of ['--bg', '--bg-side', '--bg-raised', '--bg-active', '--bg-hover']) expect(contrast(v['--fg-strong']!, v[back]!), `${editor} ${uiTheme} ${back}`).toBeGreaterThanOrEqual(4.5)
    for (const back of ['--bg', '--bg-side', '--bg-raised']) expect(contrast(v['--fg']!, v[back]!), `${editor} ${uiTheme} ${back}`).toBeGreaterThanOrEqual(4.5)
  }
})

test('a theme is as light as its editor, whatever it says', async () => {
  const of = (background: string, uiTheme: 'vs' | 'vs-dark' | 'hc-black' | 'hc-light') => readTheme(async () => JSON.stringify({ colors: { 'editor.background': background } }), 'a.json', uiTheme).then((t) => [t.type, t.base])
  expect(await of('#ffffff', 'vs-dark')).toEqual(['light', 'vs'])
  expect(await of('#000000', 'vs')).toEqual(['dark', 'vs-dark'])
  expect(await of('#ffffff', 'hc-black')).toEqual(['light', 'hc-light'])
  expect(await of('#000000', 'hc-light')).toEqual(['dark', 'hc-black'])
})
