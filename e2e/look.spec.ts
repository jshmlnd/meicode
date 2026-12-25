import { expect, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

test('each file type has its own icon, and the accent color is applied', async () => {
  const names = ['app.ts', 'App.tsx', 'main.py', 'index.html', 'style.css', 'package.json', 'README.md', 'Main.java', 'lib.rs', 'a.php', 'notes.txt', 'run.sh', 'main.go', 'x.zzz']
  const { app, page } = await launch(
    tempRepo(Object.fromEntries([...names, 'src/a.c', 'docs/b.md', 'tests/c.rb'].map((n) => [n, 'x\n'])))
  )
  const icons = page.locator('[role=treeitem] img')
  await expect(icons).toHaveCount(names.length + 3)
  // naturalWidth is 0 when an image failed to load.
  await expect.poll(() => icons.evaluateAll((els) => els.every((e) => (e as HTMLImageElement).naturalWidth > 0))).toBe(true)
  expect(new Set(await icons.evaluateAll((els) => els.map((e) => (e as HTMLImageElement).src))).size).toBe(names.length + 3)
  await expect(page.getByRole('banner')).toHaveCSS('background-color', 'rgb(10, 10, 10)')
  await page.getByRole('treeitem', { name: 'src', exact: true }).click()
  await page.getByRole('treeitem', { name: 'app.ts', exact: true }).click()
  await expect(page.locator('.monaco-editor .cursor').first()).toHaveCSS('background-color', 'rgb(236, 72, 153)')
  await page.keyboard.press('Control+`')
  for (const part of ['.editors', '.monaco-editor-background', '.margin', '.panel', '.terminal-host .xterm-scrollable-element']) {
    await expect(page.locator(part).first()).toHaveCSS('background-color', 'rgb(17, 17, 17)')
  }
  await page.waitForTimeout(1500)
  await page.screenshot({ path: 'test-results/look.png' })
  await page.keyboard.press('Control+Shift+P')
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'test-results/look2.png' })
  await app.close()
})
