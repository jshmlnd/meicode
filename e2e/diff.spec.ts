import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

const staged = (dir: string) =>
  execFileSync('git', ['diff', '--cached', '--unified=0'], { cwd: dir, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter((l) => /^[-+][^-+]/.test(l))

const menuAt = async (page: Page, text: string, item: string) => {
  const line = page.locator('.editor.modified .view-line', { hasText: text })
  await line.click()
  await line.click({ button: 'right' })
  // Monaco ignores menu clicks right after the menu opens.
  await page.waitForTimeout(400)
  await page.getByRole('menuitem', { name: item }).click()
  await expect(page.getByRole('menuitem', { name: item })).toBeHidden()
}

test('stage, unstage and revert single hunks in the diff view', async () => {
  const lines = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map((l) => `line-${l}`)
  const dir = tempRepo({ 'x.txt': lines.join('\n') + '\n' })
  writeFileSync(join(dir, 'x.txt'), lines.join('\n').replace('line-b', 'line-BB').replace('line-i', 'line-II') + '\n')
  const { app, page } = await launch(dir)
  await expect(page.getByRole('tree')).toBeVisible()
  await page.keyboard.press('Control+Shift+G')
  await page.getByRole('button', { name: 'x.txt', exact: true }).click()
  await expect(page.locator('.editor.modified .line-insert').first()).toBeAttached()
  await page.screenshot({ path: 'test-results/diff.png' })

  await menuAt(page, 'line-II', 'Stage Hunk')
  await expect.poll(() => staged(dir)).toEqual(['-line-i', '+line-II'])

  await menuAt(page, 'line-BB', 'Revert Hunk')
  await expect(page.locator('.editor.modified')).not.toContainText('line-BB')
  await page.keyboard.press('Control+s')
  await expect.poll(() => readFileSync(join(dir, 'x.txt'), 'utf8')).toContain('line-b\n')
  expect(staged(dir)).toEqual(['-line-i', '+line-II'])

  await page.getByRole('region', { name: 'Staged Changes' }).getByRole('button', { name: 'x.txt', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'x.txt (Index)' })).toBeVisible()
  await expect(page.locator('.editor.modified')).toContainText('line-II')
  await menuAt(page, 'line-II', 'Unstage Hunk')
  await expect.poll(() => staged(dir)).toEqual([])
  expect(readFileSync(join(dir, 'x.txt'), 'utf8')).toContain('line-II')
  await app.close()
})
