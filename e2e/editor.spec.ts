import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

/** Replaces the native three-way prompt with a fixed answer and counts how often it was shown. */
const answerPrompts = (app: ElectronApplication, response: number) =>
  app.evaluate(({ dialog }, response) => {
    const g = globalThis as unknown as { prompts: string[] }
    g.prompts = []
    dialog.showMessageBox = (async (_w: unknown, o: { message: string }) => {
      g.prompts.push(o.message)
      return { response, checkboxChecked: false }
    }) as never
    dialog.showMessageBoxSync = ((_w: unknown, o: { message: string }) => {
      g.prompts.push(o.message)
      return response
    }) as never
  }, response)
const prompts = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { prompts: string[] }).prompts)

const openFile = async (page: Page, name: string) => {
  await page.getByRole('treeitem', { name, exact: true }).click()
  await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.view-lines')).toBeVisible()
}
const typeAtStart = async (page: Page, text: string) => {
  await page.locator('.monaco-editor').first().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type(text)
}
const read = (dir: string, name: string) => readFileSync(join(dir, name), 'utf8')

test('open, highlight, edit and save', async () => {
  const dir = tempRepo({ 'a.ts': 'const greeting: string = "hi" // note\r\n' })
  const { app, page } = await launch(dir)
  await openFile(page, 'a.ts')
  await expect(async () => {
    const colors = await page.locator('.view-line span span').evaluateAll((els) => els.map((e) => getComputedStyle(e).color))
    expect(new Set(colors).size).toBeGreaterThan(3)
  }).toPass()
  await typeAtStart(page, 'hello ')
  await expect(page.getByRole('tab', { name: 'a.ts, unsaved' })).toBeVisible()
  await page.keyboard.press('Control+s')
  await expect(page.getByRole('tab', { name: 'a.ts', exact: true })).toBeVisible()
  expect(read(dir, 'a.ts')).toBe('hello const greeting: string = "hi" // note\r\n')
  await page.screenshot({ path: 'test-results/editor.png' })
  await app.close()
})

test('closing an edited tab asks; cancel keeps it, save writes it', async () => {
  const dir = tempRepo({ 'a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await openFile(page, 'a.txt')
  await typeAtStart(page, 'Z')
  await answerPrompts(app, 2)
  await page.keyboard.press('Control+w')
  await expect.poll(() => prompts(app)).toEqual(['Save changes to a.txt?'])
  await expect(page.getByRole('tab', { name: 'a.txt' })).toBeVisible()
  expect(read(dir, 'a.txt')).toBe('x\n')
  await answerPrompts(app, 0)
  await page.keyboard.press('Control+w')
  await expect(page.getByRole('tab', { name: 'a.txt' })).toBeHidden()
  expect(read(dir, 'a.txt')).toBe('Zx\n')
  await app.close()
})

test('tabs are moved by dragging and with the keyboard, and closed with a button', async () => {
  const { app, page } = await launch(tempRepo({ 'a x.md': 'A\n', 'b.txt': 'B\n', 'c.txt': 'C\n' }))
  for (const name of ['a x.md', 'b.txt', 'c.txt']) await openFile(page, name)
  const strip = page.getByRole('tablist', { name: 'Open files' })
  const tab = (name: string) => strip.getByRole('tab', { name, exact: true })
  // In a narrower group, the open tab moves into sight.
  await page.getByRole('button', { name: 'Split editor right' }).click()
  await expect(strip).toHaveCount(2)
  await expect(tab('c.txt').first()).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Control+w')
  await expect(strip).toHaveCount(1)

  await tab('a x.md').click()
  await expect(page.locator('.view-lines')).toContainText('A')
  await expect(page.locator('.monaco-editor.focused')).toBeVisible()
  // Anything but none would move the editor's own menus, which are placed on the window.
  await expect(page.getByRole('tabpanel').locator('> div').first()).toHaveCSS('transform', 'none')

  const from = (await tab('a x.md').boundingBox())!
  const to = (await tab('c.txt').boundingBox())!
  await page.mouse.move(from.x + 20, from.y + 10)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width, from.y + 10, { steps: 20 })
  await page.mouse.up()
  await expect(strip.getByRole('tab')).toHaveText(['b.txt', 'c.txt', 'a x.md'])

  // The arrow keys walk along the tabs without falling into the editor.
  await tab('a x.md').press('Home')
  await expect(page.locator('.view-lines')).toContainText('B')
  await page.waitForTimeout(300)
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.view-lines')).toContainText('C')
  await page.waitForTimeout(300)
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(strip.getByRole('tab')).toHaveText(['c.txt', 'b.txt', 'a x.md'])
  // Ctrl+Tab follows the new order.
  await page.keyboard.press('Control+Tab')
  await expect(tab('b.txt')).toHaveAttribute('aria-selected', 'true')
  await strip.getByRole('button', { name: 'Close b.txt' }).click()
  await expect(strip.getByRole('tab')).toHaveText(['c.txt', 'a x.md'])
  await expect(tab('a x.md')).toHaveAttribute('aria-selected', 'true')
  await app.close()
})

test('closing the window with unsaved edits asks, and cancel keeps it open', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x\n' }))
  await openFile(page, 'a.txt')
  await typeAtStart(page, 'Z')
  await answerPrompts(app, 1)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await expect.poll(() => prompts(app)).toEqual(['You have unsaved changes. Close anyway?'])
  await expect(page.getByRole('tab', { name: 'a.txt' })).toBeVisible()
  await answerPrompts(app, 0)
  await app.close()
})

test('a clean file reloads from disk; an edited one is kept, warned about, and not overwritten unasked', async () => {
  const dir = tempRepo({ 'a.txt': 'one\n' })
  const { app, page } = await launch(dir)
  await openFile(page, 'a.txt')
  writeFileSync(join(dir, 'a.txt'), 'outside\n')
  await expect(page.locator('.view-lines')).toContainText('outside')
  await typeAtStart(page, 'mine ')
  writeFileSync(join(dir, 'a.txt'), 'theirs\n')
  await expect(page.getByText('a.txt changed on disk. Your unsaved edits were kept.')).toBeVisible()
  await expect(page.locator('.view-lines')).toContainText('mine')
  await answerPrompts(app, 1)
  await page.keyboard.press('Control+s')
  await expect.poll(async () => (await prompts(app)).length).toBe(1)
  expect(read(dir, 'a.txt')).toBe('theirs\n')
  await answerPrompts(app, 0)
  await page.keyboard.press('Control+s')
  await expect.poll(() => read(dir, 'a.txt')).toBe('mine outside\n')
  await app.close()
})

test('split shows the same document twice', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x\n' }))
  await openFile(page, 'a.txt')
  await page.keyboard.press('Control+\\')
  await expect(page.getByRole('region', { name: 'Editor group' })).toHaveCount(2)
  await typeAtStart(page, 'both ')
  await expect(page.locator('.view-lines').nth(1)).toContainText('both')
  await page.keyboard.press('Control+s')
  await expect(page.getByRole('button', { name: /unsaved/ })).toHaveCount(0)
  await app.close()
})

test('explorer creates, renames an open file, moves to the recycle bin, and follows outside changes', async () => {
  const dir = tempRepo({ 'src/deep/a.ts': 'a\n', 'b.txt': 'b\n' })
  const { app, page } = await launch(dir)
  const row = (name: string) => page.getByRole('treeitem', { name, exact: true })
  await app.evaluate(({ shell }) => {
    shell.trashItem = async (p: string) => void ((globalThis as unknown as { trashed: string }).trashed = p)
  })

  await page.getByRole('button', { name: 'New file' }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill('new.py')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'new.py' })).toBeVisible()
  expect(existsSync(join(dir, 'new.py'))).toBe(true)

  await row('new.py').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill('b.txt')
  await page.keyboard.press('Enter')
  await expect(page.getByText(/already exists/)).toBeVisible()
  expect(read(dir, 'b.txt')).toBe('b\n')

  await row('new.py').click()
  await page.keyboard.press('F2')
  await page.getByRole('textbox', { name: 'Name' }).fill('newer.py')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'newer.py' })).toBeVisible()
  expect(existsSync(join(dir, 'newer.py')) && !existsSync(join(dir, 'new.py'))).toBe(true)

  writeFileSync(join(dir, 'outside.md'), '#')
  await expect(row('outside.md')).toBeVisible()

  await row('b.txt').dragTo(row('src'), { steps: 10 })
  await expect.poll(() => existsSync(join(dir, 'src', 'b.txt'))).toBe(true)

  await row('newer.py').click()
  await page.keyboard.press('Delete')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'newer.py' })).toBeHidden()
  expect(await app.evaluate(() => (globalThis as unknown as { trashed: string }).trashed)).toBe(join(dir, 'newer.py'))
  await app.close()
})

test('a file that loads slowly takes the focus only if it is still wanted there', async () => {
  const dir = tempRepo({ 'a.txt': 'one\n', 'b.txt': 'two\n', 'c.txt': 'needle\n' })
  const { app, page } = await launch(dir)
  await openFile(page, 'a.txt') // the editor itself is loaded
  // Between hold and load, files are not read.
  await app.evaluate(({ ipcMain }) => {
    const g = globalThis as unknown as { gate?: Promise<void> }
    const { _invokeHandlers: handlers } = ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> }
    for (const channel of ['fs:read', 'git:show']) {
      const real = handlers.get(channel)!
      handlers.set(channel, async (...args) => {
        await g.gate
        return real(...args)
      })
    }
  })
  const hold = () => app.evaluate(() => {
    const g = globalThis as unknown as { gate?: Promise<void>; load: () => void }
    g.gate = new Promise((load) => (g.load = load))
  })
  const load = () => app.evaluate(() => (globalThis as unknown as { load: () => void }).load())
  const shown = (text: string) => expect(page.getByRole('main').locator('.view-lines')).toContainText(text)

  // Moved on to the TODO box: what is typed stays there.
  await hold()
  await page.getByRole('treeitem', { name: 'b.txt', exact: true }).click()
  const box = page.getByRole('textbox', { name: 'New TODO' })
  await box.click()
  await page.keyboard.type('ship')
  await load()
  await shown('two')
  await page.keyboard.type(' it')
  await expect(box).toHaveValue('ship it')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('checkbox', { name: 'ship it' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'b.txt', exact: true })).toBeVisible()

  // Opened from a search and left alone: ready to type in.
  await page.keyboard.press('Control+Shift+F')
  await page.getByRole('searchbox').fill('needle')
  await page.keyboard.press('Enter')
  await hold()
  await page.getByRole('button', { name: 'needle' }).click()
  await load()
  await shown('needle')
  await expect(page.locator('.monaco-editor.focused')).toBeVisible()

  // The same for the changes of a file.
  writeFileSync(join(dir, 'c.txt'), 'changed\n')
  await page.keyboard.press('Control+Shift+G')
  await hold()
  await page.getByRole('complementary', { name: 'Source Control' }).getByRole('button', { name: 'c.txt', exact: true }).click()
  await box.click()
  await page.keyboard.type('and')
  await load()
  await expect(page.locator('.monaco-diff-editor .modified .view-lines').last()).toContainText('changed')
  await page.keyboard.type(' more')
  await expect(box).toHaveValue('and more')
  await app.close()
})

for (const [size, many] of [['short', 0], ['long', 300]] as const) {
  test(`a ${size} tree is walked and changed with the keyboard`, async () => {
    const more = Object.fromEntries(Array.from({ length: many }, (_, i) => [`src/m${i}.txt`, 'm\n']))
    const dir = tempRepo({ 'src/deep/a.ts': 'a\n', 'src/b.txt': 'b\n', 'z.txt': 'z\n', ...more })
    const { app, page } = await launch(dir)
    const row = (name: string) => page.getByRole('treeitem', { name, exact: true })
    await row('z.txt').click()
    await page.keyboard.press('s') // jumps to a name
    await expect(row('src')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(row('b.txt')).toBeVisible()
    await expect(row('src')).toHaveAttribute('aria-expanded', 'true')
    await expect(row('b.txt')).toHaveAttribute('aria-level', '2')
    await page.keyboard.press('ArrowRight')
    await expect(row('deep')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(row('b.txt')).toBeFocused()
    await expect(row('z.txt')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('tab', { name: 'b.txt' })).toHaveAttribute('aria-selected', 'true')
    await expect(row('b.txt')).toHaveAttribute('aria-selected', 'true')

    await page.keyboard.press('F2')
    const input = row('b.txt').getByRole('textbox', { name: 'Name' })
    await expect(input).toBeFocused()
    await page.keyboard.type('new name') // spaces and letters go to the input, not the tree
    await expect(input).toHaveValue('new name.txt')
    await page.keyboard.press('Enter')
    await expect(row('new name.txt')).toHaveAttribute('aria-selected', 'true')
    expect(existsSync(join(dir, 'src/new name.txt'))).toBe(true)

    await row('deep').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'New File' }).click()
    await expect(row('New file').getByRole('textbox', { name: 'Name' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(row('New file')).toHaveCount(0)

    await row('deep').press('ArrowLeft') // closes it
    await expect(row('a.ts')).toHaveCount(0)
    await page.keyboard.press('ArrowLeft')
    await expect(row('src')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(page.getByRole('treeitem')).toHaveCount(2)
    await app.close()
  })
}

test('a Markdown file previews; its links open files here and web pages in the browser', async () => {
  const { app, page } = await launch(
    tempRepo({
      'README.md': '# Title\n\n[guide](docs/Guide.md) [gone](docs/none.md) [web](https://example.com/x) ![pic](a.png)\n',
      'docs/guide.md': '# The guide\n',
      'a.ts': 'code\n'
    })
  )
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => void ((globalThis as { opened?: string }).opened = url)
  })
  const toggle = page.getByRole('button', { name: 'Preview', exact: true })
  const preview = page.locator('.markdown-preview')
  await page.getByRole('treeitem', { name: 'a.ts' }).click()
  await expect(page.locator('.view-lines')).toContainText('code')
  await expect(toggle).toBeHidden()
  await page.getByRole('treeitem', { name: 'README.md' }).click()
  await toggle.click()
  await expect(preview.getByRole('heading', { name: 'Title' })).toBeVisible()
  await preview.getByRole('link', { name: 'web' }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as { opened?: string }).opened)).toBe('https://example.com/x')
  await preview.getByRole('link', { name: 'gone' }).click()
  await expect(page.getByText('docs/none.md was not found')).toBeVisible()
  // Spelled the way the disk spells it, so one file never gets two documents.
  await preview.getByRole('link', { name: 'guide' }).click()
  await expect(page.getByRole('tab', { name: 'guide.md', selected: true })).toBeVisible()
  await expect(preview.getByRole('heading', { name: 'The guide' })).toBeVisible()

  // A search result must show its line, not the preview.
  await page.keyboard.press('Control+Shift+F')
  await page.getByRole('searchbox', { name: 'Search' }).fill('Title')
  await page.keyboard.press('Enter')
  await page.locator('.search-match').first().click()
  await expect(preview).toBeHidden()
  await expect(page.locator('.view-lines')).toContainText('Title')

  // From the file tree it opens as a preview, and stays one when asked again.
  const inMenu = page.getByRole('menuitem', { name: 'Preview' })
  await page.keyboard.press('Control+Shift+E')
  for (let i = 0; i < 2; i++) {
    await page.getByRole('treeitem', { name: 'README.md' }).click({ button: 'right' })
    await inMenu.click()
    await expect(preview.getByRole('heading', { name: 'Title' })).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  }
  for (const name of ['a.ts', 'docs']) {
    await page.getByRole('treeitem', { name, exact: true }).click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
    await expect(inMenu).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
  await app.close()
})
