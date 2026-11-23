import { expect, test } from '@playwright/test'
import { launch } from './fixtures'

test('window opens titled meicode', async () => {
  const { app, page } = await launch()
  expect(await page.title()).toBe('meicode')
  await app.close()
})
