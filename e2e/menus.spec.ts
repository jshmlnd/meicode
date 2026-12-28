import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type ElectronApplication, expect, type Page, test } from '@playwright/test'
import { command, launch, quietProfile, tempRepo } from './fixtures'

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }

const menu = async (page: Page, name: string, ...items: string[]) => {
  // While the last one fades out, a click only finishes closing it.
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.getByRole('menubar').getByRole('menuitem', { name, exact: true }).click()
  for (const item of items) {
    const row = page.getByRole('menu').last().locator('[role^=menuitem]').filter({ hasText: new RegExp(`^${item.replace(/[()]/g, '\\$&')}((Ctrl|Shift|F\\d).*)?$`) })
    await row.click()
  }
}
const section = (page: Page, name: string) => page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name }).first().click()
const editor = (page: Page) => page.locator('.monaco-editor').first()
const text = (page: Page) => page.locator('.view-lines').first()
const openFile = async (page: Page, name: string) => {
  await page.getByRole('treeitem', { name }).dblclick()
  await expect(page.getByRole('tab', { name })).toBeVisible()
  await editor(page).click()
  await page.keyboard.press('Control+Home')
}
const saveTo = (app: ElectronApplication, file: string) =>
  app.evaluate(({ dialog }, filePath) => void (dialog.showSaveDialog = (async () => ({ canceled: !filePath, filePath })) as never), file)
const rows = (page: Page) => page.locator('.terminal-host:not([hidden]) .xterm-rows')

test('every menu has what was asked for', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await expect(page.getByRole('tree')).toBeVisible()
  const wanted: Record<string, string[]> = {
    File: ['New Text File', 'New File', 'Save', 'Save as', 'Autosave', 'Preferences'],
    Edit: ['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Find', 'Replace', 'Find in Files', 'Replace in Files'],
    View: ['Explorer', 'Search', 'Source Control', 'Toggle Primary Side Bar', 'Toggle Panel', 'Toggle Secondary Side Bar'],
    Run: ['Start Debugging', 'Stop Debugging', 'Run without Debugging', 'Restart Debugging', 'Install Additional Debuggers'],
    Terminal: ['New Terminal', 'Split Terminal', 'New Terminal Window', 'Run Task', 'Run Build Task', 'Run Active File', 'Run Selected Text'],
    Help: ['Show All Commands', 'Documentation', 'Show Release Notes', 'Keyboard Shortcuts', 'Report Issue', 'View License', 'Privacy Policy', 'Check for Updates', 'About']
  }
  for (const [name, items] of Object.entries(wanted)) {
    await menu(page, name)
    const shown = await page.getByRole('menu').last().locator('[role^=menuitem]').allTextContents()
    for (const item of items) expect(shown.some((s) => s.startsWith(item)), `${name} > ${item}`).toBe(true)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
  await app.close()
})

test('View and the title bar show and hide the parts of the window', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  const side = page.getByRole('complementary', { name: 'Explorer' })
  await expect(side).toBeVisible()
  const button = page.getByRole('banner').getByRole('button', { name: 'Toggle Primary Side Bar' })
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await button.click()
  await expect(side).toBeHidden()
  await expect(button).toHaveAttribute('aria-pressed', 'false')
  await menu(page, 'View', 'Source Control')
  await expect(page.getByRole('complementary', { name: 'Source Control' })).toBeVisible()
  const output = page.getByRole('tab', { name: 'Output' })
  await page.getByRole('button', { name: 'Toggle Panel' }).click()
  await expect(output).toBeInViewport()
  await menu(page, 'View', 'Toggle Panel')
  await expect(output).not.toBeInViewport()
  const todo = page.getByRole('tab', { name: 'TODO' })
  await expect(todo).toBeInViewport()
  await menu(page, 'View', 'Toggle Secondary Side Bar')
  await expect(todo).not.toBeInViewport()
  await app.close()
})

test('Edit works on the editor, and on a field', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'one two' }))
  await openFile(page, 'a.txt')
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' three')
  await menu(page, 'Edit', 'Undo')
  await expect(text(page)).not.toContainText('three')
  await menu(page, 'Edit', 'Redo')
  await expect(text(page)).toContainText('one two three')
  // The keyboard is back in the editor.
  await page.keyboard.type('!')
  await expect(text(page)).toContainText('three!')
  await page.keyboard.press('Control+a')
  await menu(page, 'Edit', 'Cut')
  await expect(text(page)).not.toContainText('one')
  await menu(page, 'Edit', 'Paste')
  await expect(text(page)).toContainText('one two three!')

  await menu(page, 'Edit', 'Replace')
  await expect(page.getByRole('textbox', { name: 'Replace', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  const field = page.getByPlaceholder(/^Add to/).last()
  await field.fill('todo')
  await field.press('Control+a')
  await menu(page, 'Edit', 'Copy')
  await field.press('End')
  await menu(page, 'Edit', 'Paste')
  await expect(field).toHaveValue('todotodo')
  await app.close()
})

test('a new text file is saved where the dialog says', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const outside = join(tempRepo({}), 'copy.txt')
  const { app, page } = await launch(dir)
  await expect(page.getByRole('tree')).toBeVisible()
  await menu(page, 'File', 'New Text File')
  await expect(page.getByRole('tab', { name: 'Untitled-1' })).toBeVisible()
  await editor(page).click()
  await page.keyboard.type('hello')
  await saveTo(app, '') // cancelled
  await page.keyboard.press('Control+s')
  await expect(page.getByRole('tab', { name: 'Untitled-1, unsaved' })).toBeVisible()
  await saveTo(app, join(dir, 'new', 'hi.md').replace('new\\', ''))
  await menu(page, 'File', 'Save as')
  await expect(page.getByRole('tab', { name: 'hi.md' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Untitled-1' })).toHaveCount(0)
  expect(readFileSync(join(dir, 'hi.md'), 'utf8')).toBe('hello')

  // The old file keeps what it had on disk.
  await openFile(page, 'a.txt')
  await page.keyboard.type('mine ')
  await saveTo(app, outside)
  await page.keyboard.press('Control+Shift+S')
  await expect(page.getByText(/^Saved .*copy\.txt/)).toBeVisible()
  expect(readFileSync(outside, 'utf8')).toBe('mine x')
  await expect(page.getByRole('tab', { name: 'a.txt, unsaved' })).toBeVisible()
  await saveTo(app, join(dir, 'b.txt'))
  await page.keyboard.press('Control+Shift+S')
  await expect(page.getByRole('tab', { name: 'b.txt' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'a.txt' })).toHaveCount(0)
  expect([readFileSync(join(dir, 'a.txt'), 'utf8'), readFileSync(join(dir, 'b.txt'), 'utf8')]).toEqual(['x', 'mine x'])
  await app.close()
})

test('New File asks for a name in the tree', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const { app, page } = await launch(dir)
  await expect(page.getByRole('tree')).toBeVisible()
  await menu(page, 'File', 'New File')
  await page.keyboard.type('made.ts', { delay: 30 })
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'made.ts' })).toBeVisible()
  expect(existsSync(join(dir, 'made.ts'))).toBe(true)
  await app.close()
})

test('Autosave saves files, but not over a change on disk', async () => {
  const dir = tempRepo({ 'a.txt': 'x', 'b.txt': 'x' })
  const { app, page } = await launch(dir)
  await openFile(page, 'a.txt')
  await menu(page, 'File', 'Autosave')
  await page.keyboard.type('typed ')
  await expect.poll(() => readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('typed x')
  await expect(page.getByRole('tab', { name: 'a.txt, unsaved' })).toHaveCount(0)
  await menu(page, 'File')
  await expect(page.getByRole('menuitemcheckbox', { name: 'Autosave' })).toBeChecked()
  await page.keyboard.press('Escape')
  await openFile(page, 'b.txt')
  await page.keyboard.type('typed ')
  writeFileSync(join(dir, 'b.txt'), 'theirs')
  await expect(page.getByText(/b\.txt changed on disk/).first()).toBeVisible()
  await page.keyboard.type('more ')
  await page.waitForTimeout(1500)
  expect(readFileSync(join(dir, 'b.txt'), 'utf8')).toBe('theirs')
  await app.close()
})

test('Replace in Files asks, and leaves unsaved files alone', async () => {
  const dir = tempRepo({ 'a.txt': 'foo foo\r\n', 'b.txt': 'a foo' })
  const { app, page } = await launch(dir)
  await openFile(page, 'a.txt')
  await page.keyboard.type('z')
  await menu(page, 'Edit', 'Replace in Files')
  await page.getByRole('searchbox').or(page.locator('#search-input')).first().fill('foo')
  await page.getByRole('textbox', { name: 'Replace with' }).fill('bar')
  const all = page.getByRole('button', { name: 'Replace All' })
  await all.click()
  await expect(page.getByText('Save your edits first')).toBeVisible()
  await editor(page).click()
  await page.keyboard.press('Control+z')
  await expect(page.getByRole('tab', { name: 'a.txt, unsaved' })).toHaveCount(0)
  await all.click() // the fixture answers Cancel
  await page.waitForTimeout(300)
  expect(readFileSync(join(dir, 'b.txt'), 'utf8')).toBe('a foo')
  await app.evaluate(({ dialog }) => void (dialog.showMessageBox = (async () => ({ response: 0 })) as never))
  await all.click()
  await expect(page.getByText('Changed 2 files')).toBeVisible()
  expect([readFileSync(join(dir, 'a.txt'), 'utf8'), readFileSync(join(dir, 'b.txt'), 'utf8')]).toEqual(['bar bar\r\n', 'a bar'])
  await expect(text(page)).toContainText('bar bar')
  await app.close()
})

test('terminals split, and run files, tasks and selected text', async () => {
  const dir = tempRepo({
    "it's a.js": 'console.log("ran", 6 * 7)',
    'package.json': '{"scripts":{"build":"node -p 40+3"}}',
    '.vscode/tasks.json': '{ // mine\n "tasks": [{ "label": "greet", "command": "echo", "args": ["${workspaceFolder}/x y"] }] }'
  })
  const { app, page } = await launch(dir)
  await openFile(page, "it's a.js")
  await menu(page, 'Terminal', 'Run Active File')
  await expect(rows(page)).toContainText('ran 42', { timeout: 20_000 })
  await page.keyboard.press('Control+Shift+Digit5')
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).last()).toContainText('>', { timeout: 20_000 })

  await editor(page).click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('echo ("sel" + "ected")')
  await menu(page, 'Terminal', 'Run Selected Text')
  await expect(rows(page).last()).toContainText('selected', { timeout: 20_000 })

  await menu(page, 'Terminal', 'Run Build Task')
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page)).toContainText('43', { timeout: 20_000 })
  await menu(page, 'Terminal', 'Run Task')
  await page.getByRole('option', { name: 'greet' }).click()
  await expect(rows(page)).toContainText(/x y[\s\S]*x y/, { timeout: 20_000 })
  await app.close()
})

test('a terminal window is a window of its own, and closes with its shell', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await expect(page.getByRole('tree')).toBeVisible()
  const [second] = await Promise.all([app.waitForEvent('window'), menu(page, 'Terminal', 'New Terminal Window')])
  await expect(rows(second)).toContainText('meicode-repo-', { timeout: 20_000 })
  await expect(second.getByRole('tree')).toHaveCount(0)
  await second.locator('.terminal-host').click()
  await Promise.all([second.waitForEvent('close', { timeout: 20_000 }), second.keyboard.type('exit\r')])
  await expect(page.getByRole('tree')).toBeVisible()
  await app.close()
})

test('Settings changes the app and is remembered', async () => {
  const dir = tempRepo({ 'a.ts': '\n' })
  const { app, page } = await launch(dir)
  await openFile(page, 'a.ts')
  await page.keyboard.press('Control+,')
  const settings = () => page.evaluate(() => window.meicode.settings.get())
  const size = page.getByRole('textbox', { name: 'Font size' })
  await size.fill('huge')
  await size.press('Enter')
  await expect(size).toHaveValue('14')
  await size.fill('22')
  await size.press('Enter')
  await expect.poll(async () => (await settings())['editor.fontSize']).toBe(22)
  // Every step counts, also while the one before is still being saved.
  for (let i = 0; i < 4; i++) await size.press('ArrowDown')
  await expect.poll(async () => (await settings())['editor.fontSize']).toBe(18)
  const ollama = page.getByRole('textbox', { name: 'Ollama address' })
  await ollama.fill('nowhere')
  await ollama.press('Enter')
  await expect(page.getByText('An address that starts with http:// or https://')).toBeVisible()
  expect((await settings())['ai.ollama.url']).toBe('http://localhost:11434')

  await section(page, 'Layout')
  await page.getByRole('radio', { name: 'Compact' }).click()
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('14px')

  await section(page, 'Keyboard Shortcuts')
  const key = page.getByRole('button', { name: /^(Change|Recording keys for) View: Toggle Panel\b/ })
  const output = page.getByRole('tab', { name: 'Output' })
  await expect(output).not.toBeInViewport()
  await key.click()
  await page.keyboard.press('k')
  await expect(page.getByText('K cannot be a shortcut')).toBeVisible()
  // Keys that are recorded run nothing, not even the command that has them.
  await key.click()
  await page.keyboard.press('Control+j')
  await expect(key).toHaveAccessibleName('Change View: Toggle Panel: Ctrl+J')
  await expect(output).not.toBeInViewport()
  await key.click()
  await page.keyboard.press('Control+Shift+K')
  await expect(key).toHaveAccessibleName('Change View: Toggle Panel: Ctrl+Shift+K')
  await key.click()
  await page.keyboard.press('Control+ArrowUp')
  await expect.poll(async () => (await settings()).keybindings).toEqual({ 'view.panel': 'Ctrl+ArrowUp' })
  await key.click()
  await page.keyboard.press('Control+Shift+K')
  await expect(key).toHaveAccessibleName('Change View: Toggle Panel: Ctrl+Shift+K')
  await page.keyboard.press('Control+j')
  await expect(output).not.toBeInViewport()
  await page.keyboard.press('Control+Shift+K')
  await expect(output).toBeInViewport()
  await page.getByRole('button', { name: 'Reset View: Toggle Panel' }).click()
  await expect(key).toHaveAccessibleName('Change View: Toggle Panel: Ctrl+J')
  await page.keyboard.press('Control+j')
  await expect(output).not.toBeInViewport()

  await section(page, 'Snippets')
  await page.getByRole('textbox', { name: 'Name' }).fill('Log')
  await page.getByRole('textbox', { name: 'Prefix' }).fill('lg')
  await page.getByRole('button', { name: 'Add Snippet' }).click()
  await expect(page.getByText('Write what it should put in')).toBeVisible()
  await page.getByRole('textbox', { name: 'Text' }).fill('console.log($1)')
  await page.getByRole('button', { name: 'Add Snippet' }).click()
  await expect(page.getByRole('group', { name: 'Log' })).toBeVisible()
  await page.getByRole('tab', { name: 'a.ts' }).click()
  await editor(page).click()
  await page.keyboard.type('lg', { delay: 50 })
  await expect(page.locator('.suggest-widget')).toContainText('lg')
  await page.keyboard.press('Tab')
  await page.keyboard.type('7')
  await expect(text(page)).toContainText('console.log(7)')
  await app.close()
})

test('settings.json with a mistake is not overwritten, and an open one follows the page', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await expect(page.getByRole('tree')).toBeVisible()
  await command(page, 'Preferences: Open settings.json')
  await expect(text(page)).toContainText('files.autoSave')
  await menu(page, 'File', 'Preferences', 'Settings')
  await page.getByRole('switch', { name: 'Autosave' }).click()
  await expect(page.getByRole('switch', { name: 'Autosave' })).toBeChecked()
  await page.getByRole('tab', { name: 'settings.json' }).click()
  await expect(text(page)).toContainText('"files.autoSave": true')
  await page.evaluate(() => window.meicode.settings.writeRaw('{oops'))
  await page.getByRole('tab', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: 'Word wrap' }).click()
  await expect(page.getByText(/settings\.json has a mistake/)).toBeVisible()
  expect(await page.evaluate(() => window.meicode.settings.readRaw())).toBe('{oops')
  await app.close()
})

test('Permissions lists what the AI may run, and Help opens its pages', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }), quietProfile())
  await expect(page.getByRole('tree')).toBeVisible()
  await page.evaluate(() => window.meicode.agent.allow('npm test'))
  await page.keyboard.press('Control+,')
  await section(page, 'Permissions')
  await page.getByRole('group', { name: 'npm test' }).getByRole('button', { name: 'Ask Again' }).click()
  await expect(page.getByText('None. It asks every time.')).toBeVisible()
  expect(await page.evaluate(() => window.meicode.agent.allowed())).toEqual([])

  for (const [item, heading] of [['Documentation', 'Documentation'], ['Show Release Notes', 'Release Notes'], ['View License', 'License'], ['Privacy Policy', 'Privacy Policy'], ['About', `Meicode ${version}`]]) {
    await menu(page, 'Help', item!)
    await expect(page.getByRole('heading', { name: heading!, level: 1 })).toBeVisible()
  }
  // Nothing real may be asked or opened here.
  await app.evaluate(({ net, shell }) => {
    const opened: string[] = []
    Object.assign(globalThis, { opened })
    shell.openExternal = async (url) => void opened.push(url)
    net.fetch = (async (url: string) => (opened.push(url), new Response('', { status: 404 }))) as never
  })
  await menu(page, 'Help', 'Check for Updates')
  await expect(page.getByText(`You have ${version}. No version has been published yet.`)).toBeVisible()
  await app.evaluate(({ net }) => void (net.fetch = (async () => Response.json({ tag_name: 'v9.0.0' })) as never))
  await page.getByRole('button', { name: 'Check for Updates' }).click()
  await page.getByRole('button', { name: 'Open Download Page' }).click()
  await menu(page, 'Help', 'Report Issue')
  const opened = () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
  await expect.poll(opened).toEqual([
    'https://api.github.com/repos/jshmlnd/meicode/releases/latest',
    'https://github.com/jshmlnd/meicode/releases/tag/v9.0.0',
    'https://github.com/jshmlnd/meicode/issues/new'
  ])

  // A second check that finds the same version adds nothing.
  await page.getByRole('button', { name: 'Check for Updates' }).click()
  await expect(page.getByText(`v9.0.0 is available. You have ${version}.`, { exact: true })).toBeVisible()
  await section(page, 'Permissions')
  await page.getByRole('button', { name: 'Notifications, 1 unread' }).click()
  await page.getByText('Meicode v9.0.0 is available').click()
  await expect(page.getByRole('button', { name: 'Open Download Page' })).toBeVisible()
  await app.close()
})

test('a new version is looked for at start, once, unless that is switched off', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }), quietProfile())
  await app.evaluate(({ net }) => {
    const asked: string[] = []
    Object.assign(globalThis, { asked })
    net.fetch = (async (url: string) => (asked.push(url), Response.json({ tag_name: 'v9.0.0' }))) as never
  })
  const asked = () => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)
  const tree = page.getByRole('tree')
  await expect(tree).toBeVisible()
  await page.reload()
  await expect(tree).toBeVisible()
  await page.keyboard.press('Control+,')
  await section(page, 'Updates')
  await expect(page.getByText('Not checked yet.')).toBeVisible()
  expect(await asked()).toEqual([])

  await page.getByRole('switch', { name: 'Check at start' }).click()
  await expect.poll(() => page.evaluate(async () => (await window.meicode.settings.get())['updates.checkAtStart'])).toBe(true)
  // Opening a folder loads the page again; GitHub is not asked again for that.
  for (let i = 0; i < 2; i++) {
    await page.reload()
    await expect(page.getByRole('button', { name: 'Notifications, 1 unread' })).toBeVisible()
  }
  expect(await asked()).toEqual(['https://api.github.com/repos/jshmlnd/meicode/releases/latest'])
  await app.close()
})

test('closing a new text file asks, and Save writes it and closes it', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const { app, page } = await launch(dir)
  await expect(page.getByRole('tree')).toBeVisible()
  await page.keyboard.press('Control+n')
  await editor(page).click()
  await page.keyboard.type('kept')
  const tab = page.getByRole('tab', { name: /^Untitled-/ })
  await page.keyboard.press('Control+w') // the fixture answers Cancel
  await page.waitForTimeout(300)
  await expect(tab).toBeVisible()
  await app.evaluate(({ dialog }) => void (dialog.showMessageBox = (async () => ({ response: 0 })) as never))
  await saveTo(app, '') // Save, but then no file is picked
  await page.keyboard.press('Control+w')
  await page.waitForTimeout(300)
  await expect(tab).toBeVisible()
  await saveTo(app, join(dir, 'kept.txt'))
  await page.keyboard.press('Control+w')
  await expect(tab).toHaveCount(0)
  expect(readFileSync(join(dir, 'kept.txt'), 'utf8')).toBe('kept')
  await app.close()
})

test('Ctrl+O and Ctrl+Shift+N still open a folder and a window', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  const other = tempRepo({ 'other.txt': 'x' })
  await expect(page.getByRole('tree')).toBeVisible()
  await Promise.all([app.waitForEvent('window'), page.keyboard.press('Control+Shift+N')])
  await app.evaluate(({ dialog }, folder) => void (dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as never), other)
  await page.keyboard.press('Control+o')
  await expect(page.getByRole('treeitem', { name: 'other.txt' })).toBeVisible()
  await app.close()
})
