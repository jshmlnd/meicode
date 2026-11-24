import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as baseExpect, type Page, test } from '@playwright/test'
import { fakeModel, type Turn } from './fakeModel'
import { launch, tempRepo } from './fixtures'

test.setTimeout(120_000)
const expect = baseExpect.configure({ timeout: 20_000 })
const closers: (() => void)[] = []
test.afterEach(() => closers.splice(0).forEach((close) => close()))

async function start(...turns: Turn[]) {
  const fake = await fakeModel(...turns)
  closers.push(fake.close)
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ 'ai.ollama.url': fake.url }))
  const { page } = await launch(tempRepo({ 'a.ts': 'const before = 1\n\nconst after = 2\n', '.env': 'SECRET=1\n' }), profile)
  return { fake, page }
}
const toggle = (page: Page) => page.getByRole('contentinfo').getByRole('button', { name: /Completions/ })
async function edit(page: Page, file: string) {
  await page.getByRole('treeitem', { name: file }).dblclick()
  await expect(page.getByRole('tab', { name: file, selected: true })).toBeVisible()
  await expect(page.locator('.view-lines')).toContainText(file === '.env' ? 'SECRET' : 'before')
  await page.locator('.view-lines').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('ArrowDown')
}
async function turnOn(page: Page) {
  await toggle(page).click()
  await page.getByRole('button', { name: 'Completion model' }).click()
  await page.getByRole('option', { name: 'fake-2' }).click()
  await toggle(page).click()
  await expect(toggle(page)).toHaveText('Completions on')
}
const pause = (page: Page) => page.waitForTimeout(1200)

test('off until a model is picked', async () => {
  const { page, fake } = await start()
  await expect(toggle(page)).toHaveText('Completions off')
  await edit(page, 'a.ts')
  await page.keyboard.type('let x')
  await pause(page)
  expect(fake.requests).toEqual([])
  // Without a model, the button leads to where one is picked.
  await toggle(page).click()
  await expect(page.getByRole('button', { name: 'Completion model' })).toBeVisible()
  await expect(toggle(page)).toHaveText('Completions off')
})

test('typing shows a completion, Tab takes it', async () => {
  const { page, fake } = await start({ text: '```ts\n = before + 1\n```' })
  await turnOn(page)
  await edit(page, 'a.ts')
  await page.keyboard.type('let x', { delay: 30 })
  await expect(page.locator('.ghost-text-decoration, .ghost-text').first()).toBeVisible()
  // Five quick keys, one request.
  expect(fake.requests.length).toBe(1)
  expect(fake.requests[0]!.body.model).toBe('fake-2')
  const sent = JSON.stringify(fake.requests[0]!.body.messages)
  expect(sent).toContain('a.ts')
  expect(sent).toContain('const before = 1\\nlet x<CURSOR>\\nconst after = 2')
  await page.keyboard.press('Tab')
  await expect(page.locator('.view-lines')).toContainText('let x = before + 1')
})

test('nothing is sent for .env, for a note, or after switching off', async () => {
  const { page, fake } = await start()
  await turnOn(page)
  await edit(page, '.env')
  await page.keyboard.type('KEY', { delay: 30 })
  await pause(page)
  await page.getByRole('tab', { name: 'Notes', exact: true }).click()
  await page.getByRole('textbox', { name: 'New note' }).fill('private')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'private', selected: true })).toBeVisible()
  await page.waitForTimeout(500)
  await page.keyboard.type('thoughts', { delay: 30 })
  await pause(page)
  expect(fake.requests).toEqual([])
  await toggle(page).click()
  await expect(toggle(page)).toHaveText('Completions off')
  await edit(page, 'a.ts')
  await page.keyboard.type('let x', { delay: 30 })
  await pause(page)
  expect(fake.requests).toEqual([])
})

test('a failing provider only writes to Output', async () => {
  const { page, fake } = await start({ status: 500, message: 'out of order' }, { text: ' = 5' })
  await turnOn(page)
  await edit(page, 'a.ts')
  await page.keyboard.type('let x', { delay: 30 })
  await expect.poll(() => fake.requests.length).toBe(1)
  await pause(page)
  await expect(page.getByText('out of order')).toBeHidden()
  await page.keyboard.type('y', { delay: 30 })
  await expect(page.locator('.ghost-text-decoration, .ghost-text').first()).toBeVisible()
  await page.keyboard.press('Control+Shift+P')
  await page.getByRole('combobox').fill('>View: Show Output')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Panel' })).toContainText('out of order')
})
