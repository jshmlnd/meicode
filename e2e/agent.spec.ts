import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { fakeModel, type Turn } from './fakeModel'
import { launch, tempRepo } from './fixtures'

const closers: (() => void)[] = []
test.afterEach(() => closers.splice(0).forEach((close) => close()))

async function model(...turns: Turn[]) {
  const fake = await fakeModel(...turns)
  closers.push(fake.close)
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ 'ai.ollama.url': fake.url }))
  return { ...fake, profile }
}

const bar = (page: Page) => page.getByRole('complementary', { name: 'AI, Notes and TODO' })
const showAi = (page: Page) => bar(page).getByRole('tab', { name: 'AI' }).click()

async function pickModel(page: Page, name = 'fake-1') {
  await showAi(page)
  await bar(page).getByRole('button', { name: 'Agent model' }).click()
  await page.getByRole('option', { name }).click()
}

test('the interface around the panel did not change', async () => {
  const { page } = await launch(tempRepo({ 'a.txt': 'a' }))
  await bar(page).getByRole('tab', { name: 'Notes' }).click()
  const look = (selector: string) =>
    page.locator(selector).first().evaluate((e) => {
      const s = getComputedStyle(e)
      return [s.backgroundColor, s.color, s.padding, s.margin, s.fontSize, s.borderWidth, s.borderRadius, s.boxSizing, s.lineHeight]
    })
  for (const [selector, expected] of Object.entries(LOOKS)) expect([selector, ...(await look(selector))]).toEqual([selector, ...expected])
})

// As it was before Tailwind came in.
const LOOKS: Record<string, string[]> = {
  '.side-bar h2': ['rgba(0, 0, 0, 0)', 'rgb(157, 157, 157)', '8px 12px', '0px', '11px', '0px', '0px', 'border-box', '16.5px'],
  '.activity-bar button': ['rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)', '2px 6px', '0px', '13px', '0px 0px 0px 2px', '0px', 'border-box', '19.5px'],
  '.right-bar input': ['rgb(45, 45, 48)', 'rgb(204, 204, 204)', '3px 6px', '0px', '13px', '1px', '4px', 'border-box', '19.5px'],
  '.panel-tabs button': ['rgba(0, 0, 0, 0)', 'rgb(157, 157, 157)', '2px 6px', '0px', '12px', '0px', '4px', 'border-box', '18px'],
  '.status-bar': ['rgb(255, 41, 144)', 'rgb(30, 28, 30)', '0px 8px', '0px', '12px', '0px', '0px', 'border-box', '18px'],
  '[role=treeitem]': ['rgba(0, 0, 0, 0)', 'rgb(204, 204, 204)', '0px', '0px', '13px', '0px', '0px', 'border-box', '19.5px'],
  '.status-bar button': ['rgba(0, 0, 0, 0)', 'rgb(30, 28, 30)', '2px 6px', '0px', '12px', '0px', '4px', 'border-box', '18px']
}

test('a model is picked from the live list, and remembered', async () => {
  const fake = await model()
  const { page } = await launch(tempRepo({}), fake.profile)
  await showAi(page)
  await expect(bar(page).getByRole('button', { name: 'Agent model' })).toHaveText('Pick a model')
  await bar(page).getByRole('button', { name: 'Agent model' }).click()
  await expect(page.getByRole('option')).toHaveText(['fake-1', 'fake-2'])
  await expect(page.getByRole('dialog')).toContainText('Ollama')
  await page.getByRole('option', { name: 'fake-2' }).click()
  await expect(bar(page).getByRole('button', { name: 'Agent model' })).toHaveText('fake-2')
  await page.reload()
  await showAi(page)
  await expect(bar(page).getByRole('button', { name: 'Agent model' })).toHaveText('fake-2')
})

test('a provider that cannot be reached says so', async () => {
  const fake = await model()
  fake.close()
  const { page } = await launch(tempRepo({}), fake.profile)
  await showAi(page)
  await bar(page).getByRole('button', { name: 'Agent model' }).click()
  await expect(page.getByRole('dialog')).toContainText('Could not reach Ollama.')
})

test('a key is saved encrypted, and nothing shows or returns it', async () => {
  const SECRET = 'sk-ant-THIS-IS-THE-SECRET'
  const fake = await model()
  const repo = tempRepo({ 'a.txt': 'a' })
  const { app, page } = await launch(repo, fake.profile)
  await showAi(page)
  await bar(page).getByRole('button', { name: 'AI settings' }).click()
  const row = bar(page).getByRole('group', { name: 'Anthropic' })
  await row.getByLabel('Anthropic key').fill(SECRET)
  await row.getByRole('button', { name: 'Save' }).click()
  await expect(row).toContainText('Saved')
  await expect(row.getByLabel('Anthropic key')).toHaveValue('')
  expect(await page.content()).not.toContain(SECRET)
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(SECRET)
  expect(await page.evaluate(async () => JSON.stringify(await window.meicode.ai.providers()))).toContain('{"id":"anthropic","ready":true}')
  await app.close()
  for (const dir of [fake.profile, repo]) {
    for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
      if (e.isFile() && !/lockfile|LOCK/.test(e.name)) expect([e.name, readFileSync(join(e.parentPath, e.name)).includes(SECRET)]).toEqual([e.name, false])
    }
  }
  const again = await launch(repo, fake.profile)
  await showAi(again.page)
  await bar(again.page).getByRole('button', { name: 'AI settings' }).click()
  await expect(bar(again.page).getByRole('group', { name: 'Anthropic' })).toContainText('Saved')
  await bar(again.page).getByRole('group', { name: 'Anthropic' }).getByRole('button', { name: 'Remove' }).click()
  await expect(bar(again.page).getByRole('group', { name: 'Anthropic' })).not.toContainText('Saved')
})

test('a request stays with its provider', async () => {
  const other = await model()
  const fake = await model({ redirect: `${other.url}/v1/stolen` })
  const { page } = await launch(tempRepo({}), fake.profile)
  const ask = (url: string) =>
    page.evaluate(
      (url) => window.meicode.ai.fetch({ id: 'x', provider: 'ollama', url, method: 'POST', headers: {}, body: '{}' }).then(() => 'sent', String),
      url
    )
  expect(await ask(`${other.url}/v1/chat`)).toContain('Not an address of this provider.')
  expect(await ask('https://api.anthropic.com/v1/messages')).toContain('Not an address of this provider.')
  expect(await ask(`${fake.url}/v1/chat`)).toContain('Could not reach Ollama.')
  expect(fake.requests.length).toBe(1)
  expect(other.requests).toEqual([])
})
