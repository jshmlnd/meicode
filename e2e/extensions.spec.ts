import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { type ElectronApplication, expect as baseExpect, type Page, test } from '@playwright/test'
import { type FakeExtension, fakeOpenVsx, vsix } from './fakeOpenVsx'
import { launch, tempRepo } from './fixtures'

test.setTimeout(90_000)
const expect = baseExpect.configure({ timeout: 15_000 })

const THEME: FakeExtension = {
  manifest: {
    publisher: 'me', name: 'night', version: '1.0.0', displayName: 'Night Theme', description: 'Dark and calm', main: './run.js',
    contributes: { themes: [{ label: 'Night', uiTheme: 'vs-dark', path: './night.json' }], commands: [{}] }
  },
  files: { 'night.json': '{"colors": {"editor.background": "#112233"}}', 'run.js': 'x' }
}
const USELESS: FakeExtension = { manifest: { publisher: 'me', name: 'runner', version: '1.0.0', displayName: 'Runner', main: './x.js', contributes: { commands: [] } } }

const profileDir = () => mkdtempSync(join(tmpdir(), 'meicode-profile-'))
const installedIn = (profile: string) => (existsSync(join(profile, 'extensions')) ? readdirSync(join(profile, 'extensions')) : [])
const view = (page: Page) => page.getByRole('complementary', { name: 'Extensions' })
const list = (page: Page) => view(page).getByRole('region', { name: 'Installed' })
const results = (page: Page) => view(page).getByRole('region', { name: 'Open VSX' })
async function show(page: Page) {
  await expect(page.getByRole('button', { name: 'Extensions', exact: true })).toBeVisible()
  await page.keyboard.press('Control+Shift+X')
  await expect(view(page)).toBeVisible()
}
async function search(page: Page, text: string) {
  await view(page).getByRole('textbox', { name: 'Search Open VSX' }).fill(text)
  await page.keyboard.press('Enter')
}
async function answer(app: ElectronApplication, file: string | null) {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = (async () => ({ canceled: !file, filePaths: file ? [file] : [] })) as never
  }, file)
}

test('search, look, install, disable, update and uninstall, seen by every window', async () => {
  const store = await fakeOpenVsx(THEME, USELESS)
  const profile = profileDir()
  const { app, page } = await launch(undefined, profile, store.env)
  await show(page)
  await expect(list(page)).toContainText('No extensions')
  await page.waitForTimeout(500)
  expect(store.requests).toEqual([])

  await search(page, 'night')
  const found = results(page).getByRole('group').filter({ hasText: 'Night Theme' })
  await expect(found).toContainText('me')
  await expect(found).toContainText('Dark and calm')
  await found.locator('summary').click()
  await expect(found).toContainText('1 color theme: Night')
  await expect(found).toContainText('commands')
  await expect(found).toContainText('its program')
  expect(installedIn(profile)).toEqual([])

  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.meicode.workspace.newWindow())
  const second = await opened
  await show(second)
  await found.getByRole('button', { name: 'Install' }).click()
  for (const p of [page, second]) await expect(list(p)).toContainText('Night Theme')
  expect(installedIn(profile)).toEqual(['me.night-1.0.0'])
  expect(readdirSync(join(profile, 'extensions', 'me.night-1.0.0')).sort()).toEqual(['night.json', 'package.json'])
  await expect(found.getByRole('button', { name: 'Install' })).toHaveCount(0)
  await expect(found).toContainText('Installed')

  const mine = list(page).getByRole('group').filter({ hasText: 'Night Theme' })
  await mine.locator('summary').click()
  await mine.getByRole('button', { name: 'Disable' }).click()
  for (const p of [page, second]) await expect(list(p)).toContainText('Off')
  await mine.getByRole('button', { name: 'Enable' }).click()
  await expect(list(second)).not.toContainText('Off')

  await view(page).getByRole('button', { name: 'Check for Updates' }).click()
  await expect(view(page).getByRole('status')).toContainText('Everything is up to date.')
  THEME.manifest.version = '1.1.0'
  await view(page).getByRole('button', { name: 'Check for Updates' }).click()
  await mine.getByRole('button', { name: 'Update to 1.1.0' }).click()
  await expect(mine).toContainText('1.1.0')
  await expect(mine.getByRole('button', { name: /Update to/ })).toHaveCount(0)
  expect(installedIn(profile)).toEqual(['me.night-1.1.0'])
  THEME.manifest.version = '1.0.0'

  await mine.getByRole('button', { name: 'Uninstall' }).click()
  const ask = page.getByRole('alertdialog')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect(installedIn(profile)).toEqual(['me.night-1.1.0'])
  await mine.getByRole('button', { name: 'Uninstall' }).click()
  await ask.getByRole('button', { name: 'Uninstall' }).click()
  for (const p of [page, second]) await expect(list(p)).toContainText('No extensions')
  expect(installedIn(profile)).toEqual([])
  await app.close()
  store.close()
})

test('what cannot be installed says why', async () => {
  const store = await fakeOpenVsx(THEME, USELESS)
  const profile = profileDir()
  const { app, page } = await launch(undefined, profile, store.env)
  await show(page)

  await search(page, 'runner')
  const useless = results(page).getByRole('group').filter({ hasText: 'Runner' })
  await useless.locator('summary').click()
  await expect(useless).toContainText('meicode can use nothing of it.')
  await expect(useless.getByRole('button', { name: 'Install' })).toHaveCount(0)
  await search(page, 'zzz')
  await expect(view(page).getByRole('status')).toContainText('No results')

  await search(page, 'night')
  const found = results(page).getByRole('group').filter({ hasText: 'Night Theme' })
  await found.locator('summary').click()
  store.answers['/sha256/me/night'] = (res) => res.end('0'.repeat(64))
  await found.getByRole('button', { name: 'Install' }).click()
  await expect(page.getByText('The download from Open VSX is damaged. Nothing was installed.')).toBeVisible()
  store.answers['/download/me/night'] = (res) => res.writeHead(503).end()
  delete store.answers['/sha256/me/night']
  await found.getByRole('button', { name: 'Install' }).click()
  await expect(page.getByText('Open VSX answered with error 503.')).toBeVisible()

  store.close()
  await search(page, 'night')
  await expect(view(page).getByRole('status')).toContainText('Could not reach Open VSX.')
  await expect(results(page)).toHaveCount(0)
  await view(page).getByRole('button', { name: 'Check for Updates' }).click()
  await expect(view(page).getByRole('status')).toContainText('Everything is up to date.')
  await expect(list(page)).toContainText('No extensions')
  expect(installedIn(profile)).toEqual([])
  await app.close()
})

test('a package from a file, also without a connection', async () => {
  const profile = profileDir()
  const { app, page } = await launch(undefined, profile, { MEICODE_OPENVSX: 'http://127.0.0.1:9' })
  await show(page)
  const button = view(page).getByRole('button', { name: 'Install from VSIX…' })
  await answer(app, null)
  await button.click()
  await page.waitForTimeout(300)
  expect(installedIn(profile)).toEqual([])

  const file = join(profile, 'a.vsix')
  writeFileSync(file, vsix(THEME))
  await answer(app, file)
  await button.click()
  await expect(list(page)).toContainText('Night Theme')

  writeFileSync(file, 'not a package')
  await button.click()
  await expect(page.getByText('This is not an extension package.')).toBeVisible()
  writeFileSync(file, vsix(USELESS))
  await button.click()
  await expect(page.getByText('meicode can use nothing of this extension.')).toBeVisible()
  expect(installedIn(profile)).toEqual(['me.night-1.0.0'])

  await view(page).getByRole('button', { name: 'Check for Updates' }).click()
  await expect(view(page).getByRole('status')).toContainText('Could not reach Open VSX.')
  await app.close()

  const off = await launch(undefined, profile, undefined, ['--no-extensions'])
  await show(off.page)
  await expect(view(off.page)).toContainText('Extensions are off: meicode was started with --no-extensions.')
  await expect(list(off.page)).not.toContainText('Night Theme')
  await off.app.close()
})

/** Puts an extension into a profile, as if it had been installed. */
function installed(profile: string, { manifest, files = {} }: FakeExtension): void {
  const dir = join(profile, 'extensions', `${manifest.publisher}.${manifest.name}-${manifest.version}`.toLowerCase())
  for (const [path, text] of Object.entries({ 'package.json': JSON.stringify(manifest), ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}
async function command(page: Page, title: string, then: string) {
  await page.keyboard.press('Control+Shift+P')
  await page.getByPlaceholder('Type a command').fill(`>${title}`)
  await page.getByRole('option', { name: title }).first().click()
  await page.getByRole('option', { name: then }).first().click()
}
const color = (page: Page, selector: string, property: string, value: string) =>
  expect(page.locator(selector).first(), selector).toHaveCSS(property, value)
const settingsOf = (profile: string) => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8'))

const THEMES: FakeExtension = {
  manifest: {
    publisher: 'me', name: 'themes', version: '1.0.0', displayName: 'Themes',
    contributes: {
      themes: [
        { label: 'Night', uiTheme: 'vs-dark', path: './night.json' },
        { label: 'Day', uiTheme: 'vs', path: './day.json' },
        { label: 'Broken', uiTheme: 'vs-dark', path: './broken.json' },
        { label: 'Odd', uiTheme: 'vs-dark', path: './odd.json' }
      ]
    }
  },
  files: {
    'night.json': `{ // night
      "colors": { "editor.background": "#001020", "sideBar.background": "#002040", "button.background": "#00ff00", "button.foreground": "#000000",
        "foreground": "#eeeeee", "editor.foreground": "#dddddd", "terminal.background": "#000008", },
      "tokenColors": [{ "scope": "keyword, storage", "settings": { "foreground": "#ff8800", "fontStyle": "bold" } }, { "scope": "string", "settings": { "foreground": "#00ffff" } }],
    }`,
    'day.json': '{"colors": {"editor.background": "#fffff0", "button.background": "#0000ff", "button.foreground": "#ffffff"}, "tokenColors": [{"scope": "storage", "settings": {"foreground": "#aa0000"}}]}',
    'broken.json': '{"colors": ',
    'odd.json': '{"include": "./gone.json", "colors": {"editor.background": "#111111"}, "tokenColors": [{"scope": ["string"], "settings": {"foreground": "#00ffff"}}, null, {"scope": "x"}, {"settings": {"foreground": "red"}}]}'
  }
}
const token = (page: Page, text: string) => page.locator('.code-view:not([hidden]) .view-line span > span').filter({ hasText: new RegExp(`^${text.replaceAll(' ', '.')}$`) }).first()
/** The page reads only what it needs of the terminal. */
const terminalBackground = (page: Page) => page.locator('.terminal-host .xterm-scrollable-element').first()

test('a color theme colors the whole window, in every window, and after a restart', async () => {
  const profile = profileDir()
  installed(profile, THEMES)
  const repo = tempRepo({ 'a.ts': 'const a = "x"\n' })
  let { app, page } = await launch(repo, profile)
  await page.getByRole('treeitem', { name: 'a.ts', exact: true }).click()
  await expect(token(page, 'const')).toHaveCSS('color', 'rgb(86, 156, 214)')
  await page.keyboard.press('Control+`')
  await expect(terminalBackground(page)).toHaveCSS('background-color', 'rgb(30, 28, 30)')
  await page.evaluate(() => window.meicode.settings.set('editor.tabSize', 2))
  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.meicode.workspace.newWindow())
  const second = await opened
  await expect(second.locator('.status-bar')).toBeVisible()

  const night = async (p: Page) => {
    await color(p, '.side-bar', 'background-color', 'rgb(0, 32, 64)')
    await color(p, '.status-bar', 'background-color', 'rgb(0, 255, 0)')
    await color(p, '.status-bar', 'color', 'rgb(0, 0, 0)')
  }
  await command(page, 'Preferences: Color Theme', 'Night')
  await night(page)
  await night(second)
  await color(page, '.monaco-editor-background', 'background-color', 'rgb(0, 16, 32)')
  await expect(token(page, 'const')).toHaveCSS('color', 'rgb(255, 136, 0)')
  await expect(token(page, 'const')).toHaveCSS('font-weight', '700')
  await expect(token(page, '"x"')).toHaveCSS('color', 'rgb(0, 255, 255)')
  await expect(terminalBackground(page)).toHaveCSS('background-color', 'rgb(0, 0, 8)')
  expect(settingsOf(profile)).toEqual({ 'editor.tabSize': 2, 'workbench.colorTheme': 'Night' })
  await app.close()

  ;({ app, page } = await launch(repo, profile))
  await night(page)
  await page.getByRole('treeitem', { name: 'a.ts', exact: true }).click()
  await expect(token(page, 'const')).toHaveCSS('color', 'rgb(255, 136, 0)')

  await command(page, 'Preferences: Color Theme', 'Day')
  await color(page, '.monaco-editor-background', 'background-color', 'rgb(255, 255, 240)')
  await expect(token(page, 'const')).toHaveCSS('color', 'rgb(170, 0, 0)')
  await color(page, 'html', 'color-scheme', 'light')
  await color(page, '.status-bar', 'background-color', 'rgb(0, 0, 255)')
  await page.keyboard.press('Control+Alt+I')
  // Text on a page as light as this one must be dark.
  const light = await page.evaluate(() =>
    ['.right-bar', '.side-bar', '.panel-tabs'].map((s) => getComputedStyle(document.querySelector(s)!).color.match(/\d+/g)!.slice(0, 3).every((c) => Number(c) < 130))
  )
  expect(light).toEqual([true, true, true])
  await page.screenshot({ path: 'test-results/look-light.png' })

  await command(page, 'Preferences: Color Theme', 'meicode Dark')
  await color(page, '.status-bar', 'background-color', 'rgb(255, 41, 144)')
  await color(page, '.monaco-editor-background', 'background-color', 'rgb(30, 28, 30)')
  await expect(token(page, 'const')).toHaveCSS('color', 'rgb(86, 156, 214)')
  await expect(token(page, 'const')).toHaveCSS('font-weight', '400')
  await color(page, 'html', 'color-scheme', 'dark')
  expect(settingsOf(profile)['workbench.colorTheme']).toBeNull()
  await app.close()
})

test('a theme that is broken or gone leaves the window usable and says so', async () => {
  const profile = profileDir()
  installed(profile, THEMES)
  const { app, page } = await launch(tempRepo({ 'a.ts': 'const a = "x"\n' }), profile)
  await page.getByRole('treeitem', { name: 'a.ts', exact: true }).click()
  await command(page, 'Preferences: Color Theme', 'Night')
  await color(page, '.side-bar', 'background-color', 'rgb(0, 32, 64)')
  await command(page, 'Preferences: Color Theme', 'Broken')
  await expect(page.getByText('Could not use the color theme Broken').first()).toBeVisible()
  await color(page, '.side-bar', 'background-color', 'rgb(0, 32, 64)')
  await command(page, 'Preferences: Color Theme', 'Odd')
  await color(page, '.monaco-editor-background', 'background-color', 'rgb(17, 17, 17)')
  await expect(token(page, '"x"')).toHaveCSS('color', 'rgb(0, 255, 255)')

  await page.evaluate(() => window.meicode.extensions.setEnabled('me.themes', false))
  await color(page, '.status-bar', 'background-color', 'rgb(255, 41, 144)')
  await expect(page.getByText('The color theme Odd is not installed.').first()).toBeVisible()
  await page.evaluate(() => window.meicode.extensions.setEnabled('me.themes', true))
  await color(page, '.monaco-editor-background', 'background-color', 'rgb(17, 17, 17)')
  await page.evaluate(() => window.meicode.extensions.uninstall('me.themes'))
  await color(page, '.status-bar', 'background-color', 'rgb(255, 41, 144)')
  await page.keyboard.press('Control+Shift+P')
  await page.getByPlaceholder('Type a command').fill('>View: Show Output')
  await page.keyboard.press('Enter')
  const log = page.locator('.log')
  await expect(log).toContainText('Broken: ')
  await expect(log).toContainText('Odd: ')
  await expect(log).toContainText('gone.json')
  await expect(log).toContainText('The color theme Odd is not installed.')
  await app.close()
})

test('an open settings.json follows a change of theme, and keeps unsaved edits', async () => {
  const profile = profileDir()
  installed(profile, THEMES)
  const { app, page } = await launch(undefined, profile)
  await expect(page.getByRole('button', { name: 'Extensions', exact: true })).toBeVisible()
  await page.keyboard.press('Control+,')
  const text = page.locator('.code-view:not([hidden]) .view-lines')
  await expect(text).toContainText('editor.fontSize')
  await command(page, 'Preferences: Color Theme', 'Night')
  await expect(text).toContainText('"Night"')
  await text.click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type(' ')
  await command(page, 'Preferences: Color Theme', 'Day')
  await expect(page.getByText('Your unsaved edits were kept.')).toBeVisible()
  writeFileSync(join(profile, 'settings.json'), '{broken')
  await command(page, 'Preferences: Color Theme', 'Night')
  await expect(page.getByText('settings.json has a mistake. Correct it first.')).toBeVisible()
  expect(readFileSync(join(profile, 'settings.json'), 'utf8')).toBe('{broken')
  await app.close()
})

const svg = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="${color}"/></svg>`
const ICONS: FakeExtension = {
  manifest: {
    publisher: 'me', name: 'icons', version: '1.0.0', displayName: 'Icons',
    contributes: {
      iconThemes: [{ id: 'mine', label: 'My Icons', path: './theme/icons.json' }, { id: 'font', label: 'Font Icons', path: './theme/font.json' }, { id: 'broken', label: 'Broken Icons', path: './gone.json' }],
      themes: [{ label: 'Day', uiTheme: 'vs', path: './day.json' }]
    }
  },
  files: {
    'day.json': '{}',
    'theme/icons.json': JSON.stringify({
      iconDefinitions: { f: { iconPath: './../svg/file.svg' }, t: { iconPath: '../svg/ts.svg' }, l: { iconPath: '../svg/light.svg' }, d: { iconPath: '../svg/folder.svg' }, o: { iconPath: '../svg/open.svg' }, gone: { iconPath: '../svg/gone.svg' } },
      file: 'f', folder: 'd', folderExpanded: 'o', fileExtensions: { ts: 't', md: 'gone' }, light: { fileExtensions: { ts: 'l' } }
    }),
    'theme/font.json': JSON.stringify({ iconDefinitions: { f: { fontCharacter: 'x' } }, file: 'f' }),
    'svg/file.svg': svg('red'), 'svg/ts.svg': svg('blue'), 'svg/light.svg': svg('white'), 'svg/folder.svg': svg('green'), 'svg/open.svg': svg('lime')
  }
}

test('an icon theme draws the tree, and asks for each picture once', async () => {
  const profile = profileDir()
  installed(profile, ICONS)
  const many = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`n${i}.ts`, '']))
  const repo = tempRepo({ ...many, 'a.md': '', 'b.txt': '', 'sub/c.ts': '' })
  const { app, page } = await launch(repo, profile)
  const iconOf = (name: string) => page.getByRole('treeitem', { name, exact: true }).locator('.zjkm-tree__icon').first()
  const shows = (name: string, text: string) =>
    expect.poll(async () => {
      const src = (await iconOf(name).getAttribute('src')) ?? ''
      return src.includes('base64,') ? Buffer.from(src.split('base64,')[1]!, 'base64').toString() : src
    }, { message: name }).toContain(text)
  await expect(iconOf('a.md')).toBeVisible()
  const own = await iconOf('a.md').getAttribute('src')
  const ownTs = await iconOf('n1.ts').getAttribute('src')

  await app.evaluate(({ ipcMain }) => {
    const counts: Record<string, number> = ((globalThis as { counts?: object }).counts = {})
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
    const before = handlers.get('extensions:picture')!
    handlers.set('extensions:picture', (e, id, path) => ((counts[path as string] = (counts[path as string] ?? 0) + 1), before(e, id, path)))
  })
  await command(page, 'Preferences: File Icon Theme', 'My Icons')
  await shows('n1.ts', 'blue')
  await shows('n149.ts', 'blue')
  await shows('b.txt', 'red')
  await shows('sub', 'green')
  await page.getByRole('treeitem', { name: 'sub', exact: true }).click()
  await shows('sub', 'lime')
  await expect(iconOf('a.md')).toHaveAttribute('src', own!)
  const counts = await app.evaluate(() => (globalThis as { counts?: Record<string, number> }).counts!)
  expect(Object.values(counts).every((n) => n === 1)).toBe(true)
  expect(Object.keys(counts).sort()).toEqual(['svg/file.svg', 'svg/folder.svg', 'svg/gone.svg', 'svg/open.svg', 'svg/ts.svg'])

  await command(page, 'Preferences: Color Theme', 'Day')
  await shows('n1.ts', 'white')
  await command(page, 'Preferences: File Icon Theme', 'Font Icons')
  await expect(page.getByText('It has no pictures. Icon fonts cannot be shown.').first()).toBeVisible()
  await command(page, 'Preferences: File Icon Theme', 'Broken Icons')
  await expect(page.getByText('Could not use the icon theme Broken Icons').first()).toBeVisible()
  await shows('n1.ts', 'white')
  await command(page, 'Preferences: File Icon Theme', 'meicode Icons')
  await expect(iconOf('n1.ts')).toHaveAttribute('src', ownTs!)
  expect(settingsOf(profile)['workbench.iconTheme']).toBeNull()

  await command(page, 'Preferences: File Icon Theme', 'My Icons')
  await shows('n1.ts', 'white')
  await page.evaluate(() => window.meicode.extensions.uninstall('me.icons'))
  await expect(iconOf('n1.ts')).toHaveAttribute('src', ownTs!)
  await expect(page.getByText('The icon theme mine is not installed.').first()).toBeVisible()
  await app.close()
})

const VUE: FakeExtension = {
  manifest: {
    publisher: 'me', name: 'lang', version: '1.0.0', displayName: 'Lang',
    contributes: {
      languages: [{ id: 'mylang', aliases: ['My Lang'], extensions: ['.mylang'], configuration: './rules.json' }],
      grammars: [
        { language: 'mylang', scopeName: 'source.mylang', path: './mylang.tmLanguage.json', embeddedLanguages: { 'source.ts': 'typescript' } },
        { scopeName: 'mark.injection', path: './mark.json', injectTo: ['source.ts'] },
        { scopeName: 'bad.one', path: './bad.json' }
      ],
      snippets: [{ language: 'mylang', path: './snippets.json' }, { language: 'typescript', path: './snippets.json' }]
    }
  },
  files: {
    'rules.json': '{ // rules\n "comments": { "lineComment": ";;" }, "brackets": [["<<", ">>"]], "autoClosingPairs": [["[", "]"]] }',
    'mylang.tmLanguage.json': JSON.stringify({
      scopeName: 'source.mylang',
      patterns: [
        { match: ';;.*', name: 'comment.line.x' },
        { begin: '<ts>', end: '</ts>', patterns: [{ include: 'source.ts' }] },
        { match: 'hello', name: 'keyword.control.x' }
      ]
    }),
    'mark.json': JSON.stringify({ injectionSelector: 'L:source.ts -string', patterns: [{ match: 'MARK', name: 'keyword.control.x' }] }),
    'bad.json': JSON.stringify({ patterns: 'x' }),
    'snippets.json': JSON.stringify({ Greet: { prefix: 'greetme', body: ['greet(${1:name}, $2)', '\tend$0'], description: 'Says hello' } })
  }
}

test('a language, its grammar and snippets, while its file is open', async () => {
  const profile = profileDir()
  const repo = tempRepo({ 'a.mylang': 'hello world <ts>null</ts>\n;; note\n', 'b.ts': 'const MARK = 1\n' })
  const { app, page } = await launch(repo, profile)
  await page.getByRole('treeitem', { name: 'a.mylang', exact: true }).click()
  await expect(token(page, 'hello world <ts>null</ts>')).toBeVisible()
  const file = join(profile, 'a.vsix')
  writeFileSync(file, vsix(VUE))
  await answer(app, file)
  await page.evaluate(() => window.meicode.extensions.installFile())
  await expect(token(page, 'hello')).toHaveCSS('color', 'rgb(197, 134, 192)')
  await expect(token(page, 'null')).toHaveCSS('color', 'rgb(86, 156, 214)')
  await expect(token(page, ';; note')).toHaveCSS('color', 'rgb(106, 153, 85)')

  const text = () => page.locator('.code-view:not([hidden]) .view-lines').innerText().then((t) => t.replaceAll('\u00a0', ' '))
  await page.locator('.code-view:not([hidden]) .view-lines').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('Control+/')
  await expect.poll(text).toContain(';; hello world')
  await page.keyboard.press('Control+/')
  await page.keyboard.press('Control+End')
  await page.keyboard.type('greetm')
  await expect(page.locator('.suggest-widget').getByText('greetme').first()).toBeVisible()
  await page.keyboard.press('Tab')
  await expect.poll(text).toContain('greet(name, )')
  await page.keyboard.type('you')
  await page.keyboard.press('Tab')
  await page.keyboard.type('two')
  await page.keyboard.press('Tab')
  await page.keyboard.type('[')
  await expect.poll(text).toContain('greet(you, two)')
  await expect.poll(text).toContain('end[]')

  await page.getByRole('treeitem', { name: 'b.ts', exact: true }).click()
  await expect(token(page, 'MARK')).toHaveCSS('color', 'rgb(197, 134, 192)')
  await page.locator('.code-view:not([hidden]) .view-lines').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('greetm')
  await expect(page.locator('.suggest-widget').getByText('greetme').first()).toBeVisible()
  await page.keyboard.press('Escape')

  await page.evaluate(() => window.meicode.extensions.setEnabled('me.lang', false))
  await page.getByRole('tab', { name: /a\.mylang/ }).click()
  await expect(token(page, 'hello world <ts>null</ts>')).toBeVisible()
  await page.evaluate(() => window.meicode.extensions.setEnabled('me.lang', true))
  await expect(token(page, 'hello')).toHaveCSS('color', 'rgb(197, 134, 192)')
  await page.keyboard.press('Control+Shift+P')
  await page.getByPlaceholder('Type a command').fill('>View: Show Output')
  await page.keyboard.press('Enter')
  await expect(page.locator('.log')).toContainText('bad.one: It is not a grammar.')
  await app.close()
})
