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

test('the title bar moves its window, and closing asks about unsaved edits', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  // Stand-ins, because the real ones would show the hidden window.
  await app.evaluate(({ BrowserWindow, dialog }) => {
    const win = BrowserWindow.getAllWindows()[0]!
    const calls: string[] = []
    Object.assign(globalThis, { calls })
    win.minimize = () => void calls.push('minimize')
    win.maximize = () => (calls.push('maximize'), void win.emit('maximize'))
    dialog.showMessageBoxSync = () => (calls.push('asked'), 1)
  })
  const calls = () => app.evaluate(() => (globalThis as unknown as { calls: string[] }).calls)
  const bar = page.getByRole('banner')
  await bar.getByRole('button', { name: 'Minimize' }).click()
  await bar.getByRole('button', { name: 'Maximize' }).click()
  await expect(bar.getByRole('button', { name: 'Restore' })).toBeVisible()
  expect(await calls()).toEqual(['minimize', 'maximize'])

  await page.getByRole('treeitem', { name: 'a.txt' }).dblclick()
  await expect(page.locator('.view-lines')).toContainText('x')
  await page.locator('.view-lines').click()
  await page.keyboard.type('typed')
  await expect(page.getByRole('tab', { name: 'a.txt, unsaved' })).toBeVisible()
  await bar.getByRole('button', { name: 'Close' }).click()
  await expect.poll(calls).toContain('asked')
  expect(page.isClosed()).toBe(false)
  await app.evaluate(({ dialog }) => void (dialog.showMessageBoxSync = () => 0))
  await Promise.all([page.waitForEvent('close'), bar.getByRole('button', { name: 'Close' }).click()])
})
