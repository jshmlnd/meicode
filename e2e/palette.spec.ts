import { expect, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

test('quick open finds a file, and > switches to commands', async () => {
  const { app, page } = await launch(tempRepo({ 'src/deep/thing.ts': 'x', 'other.md': 'y' }))
  await expect(page.getByRole('tree')).toBeVisible()
  await page.keyboard.press('Control+p')
  await page.getByRole('combobox').fill('thing')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'thing.ts' })).toBeVisible()
  await expect(page.getByRole('treeitem', { name: 'thing.ts', exact: true })).toBeVisible()

  await page.keyboard.press('Control+p')
  await page.getByRole('combobox').fill('>toggle panel')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'Output' })).toBeInViewport()

  await page.keyboard.press('Control+Shift+P')
  await page.getByRole('combobox').fill('>open settings.json')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'settings.json' })).toBeVisible()
  await expect(page.locator('.view-lines')).toContainText('editor.fontSize')
  await page.locator('.monaco-editor').first().click()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type('{"editor.fontSize": 30')
  await page.keyboard.press('Control+s')
  await expect.poll(() => page.locator('.view-line').first().evaluate((e) => getComputedStyle(e).fontSize)).toBe('30px')
  await app.close()
})
