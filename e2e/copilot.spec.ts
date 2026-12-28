import { cpSync, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as baseExpect, type Page, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

test.setTimeout(120_000)
const expect = baseExpect.configure({ timeout: 20_000 })
const bar = (page: Page) => page.getByRole('complementary', { name: 'AI, Notes and TODO' })

async function start() {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const main = join(profile, 'language-server.js')
  cpSync(join(import.meta.dirname, 'fakeCopilot.cjs'), main)
  const heard = join(profile, 'heard.txt')
  const repo = tempRepo({ 'a.ts': 'const before = 1\n\nconst after = 2\n', '.env': 'SECRET=1\n' })
  const { app, page } = await launch(repo, profile, { MEICODE_COPILOT: main, MEICODE_FAKE_COPILOT: heard })
  // Nothing may open a real browser.
  await app.evaluate(({ shell }) => {
    const opened = ((globalThis as unknown as { opened: string[] }).opened = [] as string[])
    shell.openExternal = async (url) => void opened.push(url)
  })
  await bar(page).getByRole('tab', { name: 'AI' }).click()
  await bar(page).getByRole('button', { name: 'AI settings' }).click()
  const said = () =>
    readFileSync(heard, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { method: string; params: Record<string, unknown> })
  return { app, page, repo, heard, said, of: (method: string) => said().filter((m) => m.method === method).map((m) => m.params) }
}
async function signIn(page: Page) {
  await bar(page).getByRole('button', { name: 'Sign In' }).click()
  await expect(bar(page).getByText('Enter this code on GitHub: ABCD-1234')).toBeVisible()
  await bar(page).getByRole('button', { name: 'Copy Code and Open GitHub' }).click()
  await expect(bar(page).getByText('Signed in as octo.')).toBeVisible()
}

test('sign in, chat with Meicode\'s own tools and questions, sign out', async () => {
  const { app, page, repo, heard, of } = await start()
  // It is not even started before that.
  await expect(bar(page).getByRole('button', { name: 'Sign In' })).toBeVisible()
  expect(existsSync(heard)).toBe(false)
  await signIn(page)
  expect(await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual(['https://github.com/login/device'])
  expect(of('initialize')[0]!['workspaceFolders']).toEqual([])

  await bar(page).getByRole('button', { name: 'AI settings' }).click()
  await bar(page).getByRole('button', { name: 'Agent model' }).click()
  await page.getByRole('option', { name: 'Copilot Auto' }).click()
  const box = bar(page).getByRole('combobox', { name: 'Message' })
  await box.fill('Change it')
  await box.press('Enter')
  await bar(page).getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(bar(page).getByText(/The command said: Exit code 0/)).toBeVisible()
  await expect(bar(page).getByText('I will change it.')).toBeVisible()
  expect(readFileSync(join(repo, 'a.ts'), 'utf8')).toContain('before = 2')
  // Who answered, and how full its context is.
  await expect(bar(page).getByRole('article', { name: 'Assistant' }).getByText('Copilot Auto')).toBeVisible()
  await bar(page).getByRole('button', { name: /Context/ }).click()
  await expect(page.getByText('Skills that are always on')).toBeVisible()
  await page.keyboard.press('Escape')
  const [{ tools }] = of('conversation/updateToolsStatus') as [{ tools: { name: string; status: string }[] }]
  expect(tools.filter((t) => t.status === 'enabled').every((t) => t.name.startsWith('meicode_'))).toBe(true)
  expect(tools.filter((t) => t.status === 'disabled').map((t) => t.name)).toEqual(['read_file', 'list_dir'])
  // Only the chat was used, so it was told of no file.
  expect(of('textDocument/didOpen')).toEqual([])

  await bar(page).getByRole('button', { name: 'Usage' }).click()
  await expect(bar(page).getByRole('meter', { name: 'Premium requests' })).toHaveAttribute('aria-valuetext', '59 of 200')
  await expect(bar(page).getByRole('meter', { name: 'Completions' })).toHaveAttribute('aria-valuetext', '500 of 2,000')
  await expect(bar(page).getByText('GitHub Copilot, starts over on January 1')).toBeVisible()
  await expect(bar(page).getByText('2,400 tokens in 7 days')).toBeVisible()
  await page.screenshot({ path: 'test-results/usage.png' })
  await bar(page).getByRole('button', { name: 'Usage' }).click()

  await box.fill('no-quota')
  await box.press('Enter')
  await expect(bar(page).getByText('You have no premium requests left.')).toBeVisible()

  await bar(page).getByRole('button', { name: 'AI settings' }).click()
  await page.screenshot({ path: 'test-results/copilot.png' })
  await bar(page).getByRole('button', { name: 'Sign Out' }).click()
  await expect(bar(page).getByRole('button', { name: 'Sign In' })).toBeVisible()
  await app.close()
})

test('a page that lost track of the program gets a new one', async () => {
  const { app, page, heard } = await start()
  await page.evaluate(async () => {
    await window.meicode.copilot.start()
    window.meicode.copilot.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
  })
  await expect.poll(() => existsSync(heard)).toBe(true)
  await signIn(page)
  await app.close()
})

test('completes while typing, and never sees .env', async () => {
  const { app, page, of } = await start()
  await signIn(page)
  await bar(page).getByRole('button', { name: 'Completion model' }).click()
  await page.getByRole('option', { name: 'Copilot' }).click()
  await page.getByRole('contentinfo').getByRole('button', { name: /Completions/ }).click()
  for (const file of ['.env', 'a.ts']) {
    await page.getByRole('treeitem', { name: file }).dblclick()
    await expect(page.getByRole('tab', { name: file, selected: true })).toBeVisible()
  }
  await expect(page.locator('.view-lines')).toContainText('before')
  await page.locator('.view-lines').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.type('let x', { delay: 30 })
  await expect(page.locator('.ghost-text-decoration, .ghost-text').first()).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.locator('.view-lines')).toContainText('let x = before')
  await expect.poll(() => of('workspace/executeCommand').map((p) => p['command'])).toContain('github.copilot.didAcceptCompletionItem')
  expect(of('textDocument/didOpen').map((p) => (p['textDocument'] as { uri: string }).uri.split('/').at(-1))).toEqual(['a.ts'])
  // Off again: it forgets the file.
  await page.getByRole('contentinfo').getByRole('button', { name: /Completions/ }).click()
  await expect.poll(() => of('textDocument/didClose').length).toBe(1)
  await app.close()
})
