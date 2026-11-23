import { expect, type Page, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

const rows = (page: Page) => page.locator('.terminal-host:not([hidden]) .xterm-rows')
const run = async (page: Page, command: string) => {
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}

test('terminals run commands, keep running while hidden, and can be killed', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await expect(page.getByRole('tree')).toBeVisible()
  await page.keyboard.press('Control+`')
  await expect(rows(page)).toContainText('>', { timeout: 15_000 })
  await run(page, 'echo meicode-"o"k')
  await expect(rows(page)).toContainText('meicode-ok', { timeout: 10_000 })
  await run(page, '(Get-Location).Path.Contains("meicode-repo-").ToString() + "!"')
  await expect(rows(page)).toContainText('True!')

  await page.keyboard.press('Control+j')
  await expect(rows(page)).not.toBeInViewport()
  await page.keyboard.press('Control+`')
  await expect(rows(page)).toContainText('meicode-ok')

  await page.getByRole('button', { name: 'New terminal' }).click()
  await expect(page.getByRole('tab', { name: /^Terminal \d/ })).toHaveCount(2)
  await expect(rows(page)).toContainText('>', { timeout: 15_000 })
  await expect(rows(page)).not.toContainText('meicode-ok')
  await run(page, 'exit')
  await expect(page.getByRole('tab', { name: /^Terminal \d/ })).toHaveCount(1)
  await expect(rows(page)).toContainText('meicode-ok')
  await page.screenshot({ path: 'test-results/terminal.png' })
  await page.getByRole('button', { name: /Kill terminal/ }).click()
  await expect(page.getByRole('tab', { name: 'Output' })).not.toBeInViewport()
  await app.close()
})

test('closing the window kills its shells', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await expect(page.getByRole('tree')).toBeVisible()
  await page.keyboard.press('Control+`')
  await expect(rows(page)).toContainText('>', { timeout: 15_000 })
  await run(page, '"pid=$PID;"')
  await expect(rows(page)).toContainText(/pid=\d+;/)
  const pid = Number(/pid=(\d+);/.exec((await rows(page).textContent())!)![1])
  await app.close()
  await expect.poll(() => { try { return process.kill(pid, 0) } catch { return false } }).toBe(false)
})
