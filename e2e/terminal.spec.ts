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
  await page.getByRole('button', { name: /Kill Terminal/ }).click()
  await expect(page.getByRole('tab', { name: 'Output' })).not.toBeInViewport()
  await app.close()
})

test('closing a terminal asks first while something runs in it', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await expect(page.getByRole('tree')).toBeVisible()
  await page.keyboard.press('Control+`')
  await expect(rows(page)).toContainText('>', { timeout: 15_000 })
  await run(page, 'ping -t 127.0.0.1')
  await expect(rows(page)).toContainText('TTL=', { timeout: 15_000 })

  const kill = page.getByRole('button', { name: 'Kill terminal 1' })
  const question = page.getByRole('alertdialog', { name: 'Close Terminal 1?' })
  await kill.click()
  await question.getByRole('button', { name: 'Cancel' }).click()
  await expect(question).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Terminal 1' })).toHaveCount(1)

  await kill.click()
  await question.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('tab', { name: 'Terminal 1' })).toHaveCount(0)
  await app.close()
})

test('a terminal is renamed from its menu, and a new one takes the lowest free number', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await expect(page.getByRole('tree')).toBeVisible()
  await page.keyboard.press('Control+`')
  await expect(rows(page)).toContainText('>', { timeout: 15_000 })
  const names = page.getByRole('tablist', { name: 'Terminals' }).getByRole('tab')
  const choose = async (tab: string, item: string) => {
    await names.filter({ hasText: tab }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: item }).click()
  }
  const add = () => page.getByRole('button', { name: 'New terminal' }).click()
  const field = page.getByRole('textbox', { name: 'Name' })

  await choose('Terminal 1', 'Rename')
  await expect(field).toBeFocused()
  await run(page, 'frontend')
  await expect(names).toHaveText(['frontend'])
  await expect(page.getByRole('button', { name: 'Kill frontend' })).toBeVisible()
  await expect(page.locator('.terminal-host:not([hidden]) .xterm-helper-textarea')).toBeFocused()

  await add()
  await expect(names).toHaveText(['frontend', 'Terminal 1'])
  await add()
  await expect(names).toHaveText(['frontend', 'Terminal 1', 'Terminal 2'])

  await choose('Terminal 2', 'Rename')
  await expect(field).toBeFocused()
  await page.keyboard.type('never')
  await page.keyboard.press('Escape')
  await expect(names).toHaveText(['frontend', 'Terminal 1', 'Terminal 2'])

  await choose('Terminal 1', 'Close')
  await expect(names).toHaveText(['frontend', 'Terminal 2'])
  await add()
  await expect(names).toHaveText(['frontend', 'Terminal 2', 'Terminal 1'])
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
