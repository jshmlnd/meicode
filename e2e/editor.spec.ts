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
  await expect(page.getByRole('button', { name: 'Close a.ts (unsaved)' })).toBeVisible()
  await page.keyboard.press('Control+s')
  await expect(page.getByRole('button', { name: 'Close a.ts', exact: true })).toBeAttached()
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

  await page.locator('[role=treeitem]', { hasText: 'b.txt' }).locator('.zjkm-tree__row').dragTo(row('src').locator('.zjkm-tree__row').first(), { steps: 10 })
  await expect.poll(() => existsSync(join(dir, 'src', 'b.txt'))).toBe(true)

  await row('newer.py').click()
  await page.keyboard.press('Delete')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'newer.py' })).toBeHidden()
  expect(await app.evaluate(() => (globalThis as unknown as { trashed: string }).trashed)).toBe(join(dir, 'newer.py'))
  await app.close()
})
