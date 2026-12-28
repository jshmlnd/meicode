import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { launch, quietProfile, tempRepo } from './fixtures'

const TEXT = '---\nname: pdf\ndescription: Reads and writes PDF files.\n---\n# PDF\n<!-- a comment that formatting would hide -->\nDo it.'
const bar = (page: Page) => page.getByRole('complementary', { name: 'Skills' })

test('a skill is found in the store, read, installed, switched on and removed', async () => {
  const profile = quietProfile()
  const { app, page } = await launch(tempRepo({}), profile)
  await app.evaluate(({ net }, text) => {
    const asked = ((globalThis as unknown as { asked: string[] }).asked = [] as string[])
    net.fetch = (async (url: string) => {
      asked.push(url)
      if (url.includes('/api/search')) return Response.json({ skills: url.includes('q=design') ? [] : [{ id: 'good/skills/pdf', installs: 1234 }, { id: 'example.com/other', installs: 9 }] })
      if (url.endsWith('/api/download/good/skills/pdf')) return Response.json({ files: [{ path: 'SKILL.md', contents: text }, { path: 'scripts/go.py', contents: 'print(1)' }] })
      if (url.includes('/audit?')) return Response.json({ pdf: { snyk: { risk: 'high' }, socket: { risk: 'safe' } } })
      return new Response('', { status: 404 })
    }) as never
  }, TEXT)
  await expect(page.getByRole('tree')).toBeVisible()
  // Nothing is asked before the tab is opened.
  expect(await app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)).toEqual([])
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Skills' }).click()
  await expect(bar(page).getByText('Nothing found.')).toBeVisible()
  const box = bar(page).getByPlaceholder(/^Search skills/)
  await box.fill('pdf')
  await box.press('Enter')
  const found = bar(page).getByRole('group', { name: 'good/skills/pdf' })
  await expect(found).toContainText('good/skills, 1,234 installs')
  await expect(bar(page).getByText('other')).toHaveCount(0)
  await found.getByRole('button', { name: 'View' }).click()
  await expect(bar(page)).toContainText('a comment that formatting would hide')
  await expect(bar(page)).toContainText('Comes with scripts/go.py.')
  await expect(bar(page).getByRole('group', { name: 'Safety checks' })).toContainText('Snyk: high risk')
  await bar(page).getByRole('button', { name: 'Install', exact: true }).click()
  await expect(bar(page).getByRole('button', { name: 'Remove' })).toBeVisible()
  const file = join(profile, 'skills/pdf/SKILL.md')
  expect(readFileSync(file, 'utf8')).toBe(TEXT)

  await bar(page).getByRole('tab', { name: /^Installed/ }).click()
  const mine = bar(page).getByRole('switch', { name: 'pdf', exact: true })
  await expect(mine).not.toBeChecked()
  await mine.check()
  await expect(bar(page).getByRole('region', { name: 'Sent with every message' })).toContainText('3 skills')
  await bar(page).getByRole('button', { name: 'Only the Recommended' }).click()
  await expect(mine).not.toBeChecked()
  await expect(bar(page).getByRole('region', { name: 'Sent with every message' })).toContainText('2 skills')
  await mine.check()
  await bar(page).getByRole('group', { name: 'pdf', exact: true }).getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
  await expect(mine).toHaveCount(0)
  expect(existsSync(file)).toBe(false)
  // One with the same name does not start in every message.
  expect((await page.evaluate(() => window.meicode.skills.list())).filter((s) => s.alwaysOn).map((s) => s.name)).toEqual(['ponytail:ponytail', 'superpowers:using-superpowers'])
})
