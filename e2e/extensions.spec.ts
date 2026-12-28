import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { makeZip } from '../src/main/testing'
import { command, launch, tempRepo } from './fixtures'

const svg = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="${color}"/></svg>`
const manifest = {
  publisher: 'Demo', name: 'Pack', icon: 'img/a.svg', version: '1.2.0', displayName: 'Demo Pack', main: './main.js',
  contributes: {
    themes: [{ label: 'Demo Night', uiTheme: 'vs-dark', path: './themes/night.tmTheme' }],
    iconThemes: [{ id: 'demo-icons', label: 'Demo Icons', path: './icons/icons.json' }],
    snippets: [{ language: 'toy', path: './toy.code-snippets' }],
    languages: [{ id: 'toy', extensions: ['.toy'], configuration: './rules.json' }],
    grammars: [{ language: 'toy', scopeName: 'source.toy', path: './toy.tmLanguage.json' }]
  }
}
const vsix = (change: object = {}) => makeZip({
  '[Content_Types].xml': '<x/>',
  'extension/package.json': JSON.stringify({ ...manifest, ...change }),
  'extension/main.js': 'throw 1',
  'extension/themes/night.tmTheme': `<?xml version="1.0"?><plist version="1.0"><dict><key>settings</key><array>
    <dict><key>settings</key><dict><key>background</key><string>#102030</string><key>foreground</key><string>#eeeeee</string></dict></dict>
    <dict><key>scope</key><string>keyword, storage</string><key>settings</key><dict><key>foreground</key><string>#00ff00</string></dict></dict></array></dict></plist>`,
  'extension/icons/icons.json': JSON.stringify({ iconDefinitions: { a: { iconPath: '../img/a.svg' }, d: { iconPath: '../img/d.svg' } }, file: 'a', folder: 'd' }),
  'extension/img/a.svg': svg('red'),
  'extension/img/d.svg': svg('blue'),
  'extension/toy.code-snippets': '{"Greet": {"prefix": "greet", "body": "hello ${1:you}"}}',
  'extension/rules.json': '{"comments": {"lineComment": "%%"}}',
  'extension/toy.tmLanguage.json': JSON.stringify({ scopeName: 'source.toy', patterns: [{ match: '\\bmake\\b', name: 'keyword.control.toy' }] })
})

/** Open VSX, as far as meicode uses it. Nothing goes out. */
async function fakeRegistry(app: Awaited<ReturnType<typeof launch>>['app'], zip: Buffer, sum = createHash('sha256').update(zip).digest('hex')) {
  await app.evaluate(({ net }, { zip, sum }) => {
    const asked = ((globalThis as unknown as { asked: string[] }).asked = [] as string[])
    const at = 'https://open-vsx.org/files/'
    net.fetch = (async (url: string) => {
      asked.push(url)
      if (url.includes('/-/search')) return Response.json({ extensions: [{ namespace: 'Demo', name: 'Pack', displayName: 'Demo Pack', version: '1.2.0', description: 'For tests', downloadCount: 1234, files: { icon: `${at}logo.svg` } }, { namespace: 'Demo', name: 'Evil', displayName: 'Evil Pack', version: '1.0.0', description: 'Its logo is elsewhere', downloadCount: 1, files: { icon: 'https://example.com/logo.png' } }] })
      if (url.endsWith('/api/demo/pack')) return Response.json({ files: { download: `${at}pack.vsix`, sha256: `${at}pack.sha256` } })
      if (url.endsWith('logo.svg')) return new Response('<svg xmlns="http://www.w3.org/2000/svg"/>')
      if (url.endsWith('.sha256')) return new Response(sum)
      if (url.endsWith('.vsix')) return new Response(Uint8Array.from(atob(zip), (c) => c.charCodeAt(0)))
      return new Response('', { status: 404 })
    }) as never
  }, { zip: zip.toString('base64'), sum })
}

/** The page in Settings and the tab at the side both have the box. */
const search = async (page: Page) => {
  const box = page.getByPlaceholder(/^Search extensions/).filter({ visible: true })
  await box.fill('demo')
  await box.press('Enter')
}
const openPage = async (page: Page) => {
  await expect(page.getByRole('tree')).toBeVisible()
  await command(page, 'Preferences: Extensions')
  await search(page)
}
const inEditor = (page: Page, text: string) =>
  page.locator('.view-line span span').filter({ hasText: new RegExp(`^${text}$`) }).first().evaluate((e) => getComputedStyle(e).color)
const choose = async (page: Page, label: string, option: string) => {
  await page.getByRole('button', { name: label }).click()
  await page.getByRole('menuitemradio', { name: option }).click()
}

test('install an extension, use all it has, and remove it', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const dir = tempRepo({ 'a.toy': 'make it\n', 'b.ts': 'const b = 1\n', 'src/c.txt': 'c' })
  let { app, page } = await launch(dir, profile)
  await fakeRegistry(app, vsix())
  await page.getByRole('treeitem', { name: 'a.toy' }).dblclick()
  await expect(page.locator('.view-line').first()).toContainText('make it')
  await openPage(page)
  const row = page.getByRole('group', { name: 'Demo Pack' })
  await expect(row).toContainText('1,234 downloads')
  await row.getByRole('button', { name: 'Install' }).click()
  await expect(row.first()).toContainText('It also has parts that Meicode does not use.')

  const home = join(profile, 'extensions')
  expect(readdirSync(home)).toEqual(['demo.pack'])
  expect(existsSync(join(home, 'demo.pack', 'package.json'))).toBe(true)
  expect(existsSync(join(home, 'demo.pack', 'main.js'))).toBe(false)

  await choose(page, 'Editor theme', 'Demo Night')
  await choose(page, 'File icons', 'Demo Icons')
  const drawing = page.getByRole('treeitem', { name: 'b.ts' }).locator('img')
  await expect(drawing).toHaveAttribute('src', `data:image/svg+xml;base64,${Buffer.from(svg('red')).toString('base64')}`)

  const use = async () => {
    await page.getByRole('treeitem', { name: 'a.toy' }).dblclick()
    await expect.poll(() => inEditor(page, 'make')).toBe('rgb(0, 255, 0)')
    expect(await page.locator('.monaco-editor-background').first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(16, 32, 48)')
  }
  await use()
  await page.locator('.monaco-editor textarea, .monaco-editor .native-edit-context').first().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('greet')
  await expect(page.locator('.suggest-widget')).toContainText('greet')
  await page.keyboard.press('Tab')
  await expect(page.locator('.view-lines')).toContainText('hello you')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+/')
  await expect(page.locator('.view-lines')).toContainText('%% hello you')
  await page.keyboard.press('Control+s')
  // A language meicode knows still has its colors, in the new theme.
  await page.getByRole('treeitem', { name: 'b.ts' }).dblclick()
  await expect.poll(() => inEditor(page, 'const')).toBe('rgb(0, 255, 0)')
  await app.close()

  // It is all there again after a restart.
  ;({ app, page } = await launch(dir, profile))
  await use()
  await command(page, 'Preferences: Extensions')
  await page.getByRole('group', { name: 'Demo Pack' }).getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByText('None.', { exact: true }).filter({ visible: true })).toBeVisible()
  expect(readdirSync(home)).toEqual([])
  await expect(page.getByRole('treeitem', { name: 'b.ts' }).locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml,/)
  await page.getByRole('treeitem', { name: 'a.toy' }).dblclick()
  await expect.poll(() => page.locator('.monaco-editor-background').first().evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe('rgb(16, 32, 48)')
  await expect(page.locator('.view-line').first()).toContainText('make it')
  await app.close()
})

test('the Extensions tab finds, installs and removes, with logos', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }), mkdtempSync(join(tmpdir(), 'meicode-profile-')))
  await fakeRegistry(app, vsix())
  const views = page.getByRole('navigation', { name: 'Views' })
  await expect(views.getByRole('button', { name: 'Extensions' })).toBeVisible()
  const names = await views.getByRole('button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))
  expect(names.slice(names.indexOf('GitHub'))).toEqual(expect.arrayContaining(['Skills', 'Extensions']))
  await expect(page.getByRole('tree')).toBeVisible()
  await page.keyboard.press('Control+Shift+X')
  const tab = page.getByRole('complementary', { name: 'Extensions' })
  await expect(tab.getByText('None.', { exact: true })).toBeVisible()
  await search(page)
  const pack = tab.getByRole('group', { name: 'Demo Pack' })
  await expect(pack.locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/)
  // Only Open VSX is asked for logos.
  await expect(tab.getByRole('group', { name: 'Evil Pack' }).getByRole('img', { name: 'Evil Pack' })).toHaveText('EP')
  expect(await app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked.filter((url) => url.endsWith('logo.png')))).toEqual([])
  await pack.getByRole('button', { name: 'Install' }).click()
  await expect(pack.first().getByRole('button', { name: 'Remove' })).toBeVisible()
  await expect(pack.first().locator('img')).toHaveAttribute('src', `data:image/svg+xml;base64,${Buffer.from(svg('red')).toString('base64')}`)
  await page.screenshot({ path: 'test-results/extensions-tab.png' })
  await pack.first().getByRole('button', { name: 'Remove' }).click()
  await expect(tab.getByText('None.', { exact: true })).toBeVisible()
  await app.close()
})

test('a damaged package, another extension, and a program are refused', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }), profile)
  const left = () => (existsSync(join(profile, 'extensions')) ? readdirSync(join(profile, 'extensions')) : [])
  await fakeRegistry(app, vsix(), '0'.repeat(64))
  await openPage(page)
  const install = page.getByRole('group', { name: 'Demo Pack' }).getByRole('button', { name: 'Install' })
  for (const [zip, sum, message] of [
    [vsix(), '0'.repeat(64), 'not the file that was published'],
    [vsix({ name: 'Other' }), undefined, 'belongs to another extension'],
    [vsix({ contributes: { commands: [] } }), undefined, 'It is a program for VS Code']
  ] as const) {
    await fakeRegistry(app, zip, sum)
    await install.click()
    await expect(page.getByText(message)).toBeVisible()
    await expect(install).toBeEnabled()
    expect(left()).toEqual([])
  }
  await app.close()
})
