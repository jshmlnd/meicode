import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, expect as baseExpect, type Page, test } from '@playwright/test'
import { type FakeExtension, fakeOpenVsx, vsix } from './fakeOpenVsx'
import { launch } from './fixtures'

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
