import { expect, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

test('search, then jump to a result', async () => {
  const { app, page } = await launch(tempRepo({ 'src/a.ts': 'one\ntwo needle\n', 'b.txt': 'Needle\n' }))
  await expect(page.getByRole('tree')).toBeVisible()
  await page.keyboard.press('Control+Shift+F')
  await expect(page.getByRole('searchbox', { name: 'Search' })).toBeFocused()
  await page.keyboard.type('needle')
  await page.keyboard.press('Enter')
  await expect(page.getByText('2 results')).toBeVisible()
  await page.getByRole('button', { name: 'Match case' }).click()
  await page.getByRole('searchbox', { name: 'Search' }).press('Enter')
  await expect(page.getByText('1 result')).toBeVisible()
  await page.getByRole('button', { name: 'two needle' }).click()
  await expect(page.getByText('Ln 2, Col 5')).toBeVisible()
  await app.close()
})
