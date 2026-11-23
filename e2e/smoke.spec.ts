import { expect, test } from '@playwright/test'
import '../src/shared/api'
import { launch, tempRepo } from './fixtures'

test('window opens titled meicode', async () => {
  const { app, page } = await launch()
  expect(await page.title()).toBe('meicode')
  await app.close()
})

test('a window is bound to its folder and cannot reach outside it', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const { app, page } = await launch(dir)
  expect(await page.evaluate(() => window.meicode.workspace.root())).toBe(dir)
  await page.evaluate(() => window.meicode.fs.write('n.txt', 'hi\n', '\n', false))
  expect(await page.evaluate(() => window.meicode.fs.read('n.txt'))).toMatchObject({ kind: 'text', text: 'hi\n' })
  const failure = (run: string) => page.evaluate((js) => (0, eval)(js).then(() => 'allowed', (e: Error) => e.message), run)
  expect(await failure(`window.meicode.fs.read('../x')`)).toContain('outside workspace')
  expect(await failure(`window.meicode.fs.trash('')`)).toContain('workspace folder itself')
  expect(await failure(`window.meicode.workspace.open('C:/Windows')`)).toContain('not a recent folder')
  await app.close()
})

test('side bar and panel toggle', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  const side = page.getByRole('complementary', { name: 'Explorer' })
  await expect(side).toBeVisible()
  await page.keyboard.press('Control+b')
  await expect(side).toBeHidden()
  await page.keyboard.press('Control+b')
  await expect(side).toBeVisible()
  const panel = page.getByRole('tab', { name: 'Output' })
  await expect(panel).not.toBeInViewport()
  await page.keyboard.press('Control+j')
  await expect(panel).toBeInViewport()
  await page.getByRole('tab', { name: 'Problems' }).click()
  await expect(page.getByText('No problems have been detected in the workspace.')).toBeVisible()
  await page.screenshot({ path: 'test-results/layout.png' })
  await app.close()
})
