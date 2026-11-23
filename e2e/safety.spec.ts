import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' })

test('a branch switch that changes many files reloads the open one', async () => {
  const many = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`files/long-enough-name-to-fill-buffers-${i}.txt`, 'main\n']))
  const dir = tempRepo({ ...many, 'zz.txt': 'main\n' })
  git(dir, 'switch', '-c', 'other')
  for (const f of [...Object.keys(many), 'zz.txt']) writeFileSync(join(dir, f), 'BRANCH\n')
  git(dir, 'commit', '-am', 'branch')
  git(dir, 'switch', 'main')
  const { app, page } = await launch(dir)
  await page.getByRole('treeitem', { name: 'zz.txt', exact: true }).click()
  await expect(page.locator('.view-lines')).toContainText('main')
  git(dir, 'switch', 'other')
  await expect(page.locator('.view-lines')).toContainText('BRANCH')
  await app.close()
})

test('a renamed folder takes the open file with it', async () => {
  const dir = tempRepo({ 'src/a.txt': 'old\n', 'src2/a.txt': 'NEW\n' })
  const { app, page } = await launch(dir)
  await page.getByRole('treeitem', { name: 'src', exact: true }).click()
  await page.getByRole('treeitem', { name: 'a.txt', exact: true }).click()
  await expect(page.locator('.view-lines')).toContainText('old')
  renameSync(join(dir, 'src'), join(dir, 'gone'))
  renameSync(join(dir, 'src2'), join(dir, 'src'))
  await expect(page.locator('.view-lines')).toContainText('NEW')
  await app.close()
})

test('however a new file is typed, it opens as the one file in the tree', async () => {
  const dir = tempRepo({ 'src/a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await page.getByRole('button', { name: 'New file' }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill(String.raw`SRC\new.txt`)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'new.txt' })).toBeVisible()
  await page.getByRole('treeitem', { name: 'new.txt', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'new.txt' })).toHaveCount(1)
  expect(existsSync(join(dir, 'src', 'new.txt'))).toBe(true)
  await app.close()
})

test('renaming onto a deleted file’s unsaved tab is refused', async () => {
  const dir = tempRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
  const { app, page } = await launch(dir)
  await page.getByRole('treeitem', { name: 'a.txt', exact: true }).click()
  await expect(page.locator('.view-lines')).toContainText('a')
  await page.locator('.monaco-editor').first().click()
  await page.keyboard.type('PRECIOUS')
  rmSync(join(dir, 'a.txt'))
  await expect(page.getByRole('treeitem', { name: 'a.txt', exact: true })).toBeHidden()
  await page.getByRole('treeitem', { name: 'b.txt', exact: true }).click()
  await page.keyboard.press('F2')
  await page.getByRole('textbox', { name: 'Name' }).fill('a.txt')
  await page.keyboard.press('Enter')
  await expect(page.getByText(/has unsaved edits/)).toBeVisible()
  expect(readFileSync(join(dir, 'b.txt'), 'utf8')).toBe('b\n')
  await page.getByRole('tab', { name: 'a.txt' }).click()
  await expect(page.locator('.view-lines')).toContainText('PRECIOUS')
  await app.evaluate(({ dialog }) => void (dialog.showMessageBoxSync = () => 0))
  await app.close()
})
