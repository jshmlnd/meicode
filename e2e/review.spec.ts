import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as baseExpect, type Page, test } from '@playwright/test'
import { fakeModel, type Turn } from './fakeModel'
import { launch, tempRepo } from './fixtures'

test.setTimeout(120_000)
const expect = baseExpect.configure({ timeout: 20_000 })
const closers: (() => void)[] = []
test.afterEach(() => closers.splice(0).forEach((close) => close()))

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim()
const bar = (page: Page) => page.getByRole('complementary', { name: 'AI, Notes and TODO' })
const list = (page: Page) => page.getByRole('region', { name: 'Review', exact: true })
const finding = (path: string, line: number, severity: string, title: string, detail = 'Because.') => ({ path, line, severity, title, detail })
const says = (...findings: object[]): Turn => ({ text: JSON.stringify({ findings }) })

async function start(repo: string, ...turns: Turn[]) {
  const fake = await fakeModel(...turns)
  closers.push(fake.close)
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ 'ai.ollama.url': fake.url }))
  const { app, page } = await launch(repo, profile)
  await bar(page).getByRole('tab', { name: 'AI' }).click()
  await bar(page).getByRole('button', { name: 'Agent model' }).click()
  await page.getByRole('option', { name: 'fake-1' }).click()
  await page.getByRole('button', { name: 'Source Control', exact: true }).click()
  return { fake, app, page }
}
async function review(page: Page, what = 'Uncommitted changes', then?: string) {
  await page.getByRole('button', { name: 'Review…' }).click()
  await page.getByRole('option', { name: what, exact: true }).click()
  if (then) await page.getByRole('option', { name: then, exact: true }).click()
}

test('uncommitted changes are reviewed by the agent\'s model', async () => {
  const repo = tempRepo({ 'a.ts': 'const a = 1\n', '.gitignore': 'secret.env\n', 'package-lock.json': '{}\n' })
  writeFileSync(join(repo, 'a.ts'), 'const a = 2\n')
  writeFileSync(join(repo, 'new.ts'), 'const fresh = 1\n')
  writeFileSync(join(repo, 'secret.env'), 'TOKEN=hidden\n')
  writeFileSync(join(repo, 'package-lock.json'), '{"x":1}\n')
  const { fake, app, page } = await start(repo, says(finding('new.ts', 1, 'low', 'Small thing'), finding('a.ts', 1, 'high', '<img src=x onerror=alert(1)> **bold**')), says())
  await review(page)
  await expect(list(page).locator('.review-open')).toHaveText([/high <img src=x onerror=alert\(1\)> \*\*bold\*\*.*a\.ts:1/, /low Small thing.*new\.ts:1/])
  expect(await list(page).locator('img').count()).toBe(0)
  await list(page).getByText('1 file not reviewed').click()
  await expect(list(page)).toContainText('package-lock.json generated')
  const sent = JSON.stringify(fake.requests.at(-1)!.body)
  expect(sent).toContain('const fresh = 1')
  expect(sent).not.toContain('hidden')
  expect(fake.requests.at(-1)!.body.tools).toBeUndefined()

  await list(page).getByRole('button', { name: 'Dismiss Small thing' }).click()
  await expect(list(page).locator('.review-open')).toHaveCount(1)
  await list(page).locator('.review-open').click()
  await expect(page.getByRole('tab', { name: 'a.ts', exact: true, selected: true })).toBeVisible()
  await page.locator('.code-view:not([hidden]) .view-lines').click()
  await page.keyboard.type('x')
  await page.getByRole('button', { name: 'Source Control', exact: true }).click()
  await page.getByRole('button', { name: 'Explorer', exact: true }).click()
  await page.getByRole('button', { name: 'Source Control', exact: true }).click()
  await review(page)
  await expect(list(page)).toContainText('Unsaved edits are not part of the review. No problems found.')
  await list(page).getByRole('button', { name: 'Clear' }).click()
  await expect(list(page)).toHaveCount(0)
  await app.close()
})

test('stop, errors, nothing to review, and a large one', async () => {
  const repo = tempRepo({ 'a.ts': 'const a = 1\n' })
  const { fake, app, page } = await start(repo)
  await review(page)
  await expect(list(page)).toContainText('There is nothing to review.')
  writeFileSync(join(repo, 'a.ts'), 'const a = 2\n')
  fake.turns.push({ hang: true })
  await review(page)
  await expect.poll(() => fake.turns.length).toBe(0)
  await list(page).getByRole('button', { name: 'Stop' }).click()
  await expect(list(page)).toContainText('The review was stopped.')
  fake.turns.push({ status: 400, message: 'Context too long' })
  await review(page)
  await expect(list(page).getByRole('alert')).toContainText('Context too long')
  fake.turns.push({ text: 'Looks great!' })
  await review(page)
  await expect(list(page).getByRole('alert')).toContainText('The model gave no review that could be read.')

  const before = fake.requests.length
  for (const name of ['b.ts', 'c.ts', 'd.ts']) writeFileSync(join(repo, name), `const x = "${'y'.repeat(150_000)}"\n`)
  await review(page)
  await expect(list(page)).toContainText('The review was stopped.')
  expect(fake.requests).toHaveLength(before)
  for (const name of ['b.ts', 'c.ts', 'd.ts']) rmSync(join(repo, name))
  await app.close()
})

test('a branch compared with its base', async () => {
  const repo = tempRepo({ 'a.ts': 'const a = 1\n' })
  git(repo, 'switch', '-q', '-c', 'feat')
  writeFileSync(join(repo, 'b.ts'), 'const committed = 1\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'b')
  writeFileSync(join(repo, 'c.ts'), 'const uncommitted = 1\n')
  const { fake, app, page } = await start(repo, says(finding('b.ts', 1, 'medium', 'On the branch')))
  await review(page, 'feat compared with main')
  await expect(list(page)).toContainText('On the branch')
  const sent = JSON.stringify(fake.requests.at(-1)!.body)
  for (const text of ['const committed', 'const uncommitted']) expect(sent).toContain(text)
  await app.close()
})
