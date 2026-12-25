import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

/** Real debuggers, as in src/main/debug.test.ts. Without them a stand-in is used. */
const REAL = process.env['MEICODE_DEBUGGERS']
const MAIN = 'js-1.151.0/js-debug/src/dapDebugServer.js'

function profileWithDebuggers(): string {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  if (REAL) for (const name of ['js-1.151.0', 'python-1.8.23']) cpSync(join(REAL, name), join(profile, 'debuggers', name), { recursive: true })
  else {
    mkdirSync(join(profile, 'debuggers', MAIN, '..'), { recursive: true })
    cpSync(join(import.meta.dirname, 'fakeDebugger.cjs'), join(profile, 'debuggers', MAIN))
  }
  return profile
}

const CODE = 'const line = 1\nlet n = line\nn = n + 1\nn = n * 5\nconsole.log("done")\n'
const openFile = async (page: Page, name: string) => {
  await page.getByRole('treeitem', { name }).dblclick()
  await expect(page.locator('.view-line').first()).toBeVisible()
  await page.locator('.view-line').first().click()
  await page.keyboard.press('Control+Home')
}
const toLine = async (page: Page, line: number) => {
  await page.keyboard.press('Control+Home')
  for (let i = 1; i < line; i++) await page.keyboard.press('ArrowDown')
}
const marked = (page: Page, kind: string) => page.locator(`.glyph-margin-widgets .${kind}, .margin .${kind}`)
const at = (page: Page, line: number) => expect(page.locator('.current-line-number, .active-line-number').first()).toHaveText(String(line))
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Debug' })

test('breakpoints, stepping, variables, call stack and console', async () => {
  const { app, page } = await launch(tempRepo({ 'main.js': CODE }), profileWithDebuggers())
  await openFile(page, 'main.js')
  await toLine(page, 2)
  await page.keyboard.press('F9')
  await expect(marked(page, 'debug-breakpoint')).toHaveCount(1)
  // An edit above takes it along; saving happens by itself.
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('// note\n')
  await toLine(page, 5)
  const view = page.getByRole('complementary', { name: 'Run and Debug' })
  await page.keyboard.press('F5')
  await expect(view.getByRole('status').first()).toHaveText('Paused', { timeout: 15_000 })
  await at(page, 3)
  await expect(view.getByRole('button', { name: 'main.js:3', exact: true })).toBeVisible()
  await expect(marked(page, 'debug-here')).toHaveCount(1)
  await expect(page.locator('.debug-line')).toHaveCount(1)
  await expect(view.getByRole('tree', { name: 'Variables' }).getByRole('treeitem', { name: /^line: / })).toBeVisible()
  await expect(view.getByRole('tree', { name: 'Call stack' }).getByRole('treeitem').first()).toContainText('main.js:3')

  await page.keyboard.press('F10')
  await at(page, 4)
  // Another breakpoint while it runs, by clicking beside the line.
  await page.locator('.margin-view-overlays .line-numbers').filter({ hasText: /^5$/ }).click({ position: { x: -12, y: 8 }, force: true })
  await expect(marked(page, 'debug-breakpoint')).toHaveCount(2)
  await bar(page).getByRole('button', { name: 'Continue' }).click()
  await at(page, 5)

  const ask = page.getByRole('textbox', { name: 'Evaluate' })
  const log = page.getByRole('region', { name: 'Panel' })
  await ask.fill('line + 1')
  await ask.press('Enter')
  await expect(log).toContainText(REAL ? /> line \+ 1\s*2/ : '<line + 1>')
  await ask.fill('bad')
  await ask.press('Enter')
  await expect(log).toContainText('bad is not defined')
  if (!REAL) {
    await view.getByRole('treeitem', { name: /^box/ }).click()
    await expect(view.getByRole('treeitem', { name: /^deep: 'yes'/ })).toBeVisible()
  }
  if (process.env['SHOTS']) await page.screenshot({ path: `${process.env['SHOTS']}/debug.png` })
  await page.keyboard.press('F5')
  await expect(log).toContainText('done')
  await expect(view.getByRole('button', { name: 'Start Debugging' })).toBeVisible({ timeout: 10_000 })
  await expect(marked(page, 'debug-here')).toHaveCount(0)
  await expect(log).not.toContainText('[32m')
  await app.close()
})

test('restart, stop, and breakpoints that are there again after a restart of meicode', async () => {
  const [folder, profile] = [tempRepo({ 'main.js': CODE, 'src/b.js': CODE }), profileWithDebuggers()]
  let { app, page } = await launch(folder, profile)
  await openFile(page, 'main.js')
  await toLine(page, 4)
  await page.keyboard.press('F9')
  await page.keyboard.press('F5')
  const status = () => page.getByRole('complementary', { name: 'Run and Debug' }).getByRole('status').first()
  await expect(status()).toHaveText('Paused', { timeout: 15_000 })
  await page.keyboard.press('Control+Shift+F5')
  await expect(status()).toHaveText('Starting…')
  await expect(status()).toHaveText('Paused', { timeout: 15_000 })
  await at(page, 4)
  await page.keyboard.press('Shift+F5')
  await expect(bar(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Start Debugging' })).toBeVisible()
  await app.close()

  ;({ app, page } = await launch(folder, profile))
  await openFile(page, 'main.js')
  await expect(marked(page, 'debug-breakpoint')).toHaveCount(1)
  await page.keyboard.press('Control+Shift+D')
  await page.getByRole('button', { name: 'Remove the breakpoint at main.js:4' }).click()
  await expect(marked(page, 'debug-breakpoint')).toHaveCount(0)
  await app.close()
})

test('a debugger is downloaded only when asked, and only the right file is used', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const { app, page } = await launch(tempRepo({ 'main.js': CODE, 'a.txt': 'x' }), profile)
  await app.evaluate(({ net }) => {
    const asked = ((globalThis as unknown as { asked: string[] }).asked = [] as string[])
    net.fetch = (async (url: string) => (asked.push(url), new Response('not the debugger'))) as never
  })
  const asked = () => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)
  await openFile(page, 'a.txt')
  await page.keyboard.press('F5')
  await expect(page.getByText('There is nothing to debug here')).toBeVisible()
  await openFile(page, 'main.js')
  await page.keyboard.press('F5')
  await expect(page.getByRole('option', { name: /Download and Start/ })).toContainText('1.3 MB, js-debug by Microsoft, from GitHub')
  await page.keyboard.press('Escape')
  expect(await asked()).toEqual([])

  await page.getByRole('menuitem', { name: 'Run', exact: true }).or(page.getByRole('button', { name: 'Run', exact: true })).first().click()
  await page.getByRole('menuitem', { name: 'Install Additional Debuggers' }).click()
  await page.getByRole('option', { name: /^Python/ }).click()
  await expect(page.getByText('The download is damaged, or is not the file that was published.')).toBeVisible()
  expect(await asked()).toEqual([expect.stringContaining('files.pythonhosted.org')])
  expect(existsSync(join(profile, 'debuggers', 'python-1.8.23'))).toBe(false)
  await app.close()
})

test('launch.json: choose one, and see why it fails', async () => {
  const launchJson = JSON.stringify({ configurations: [
    { type: 'node', name: 'Fails', program: '${workspaceFolder}/fail.js', cwd: '${workspaceFolder}/nowhere', preLaunchTask: 'build' },
    { type: 'node', name: 'Works', program: '${file}' }, { type: 'go', name: 'Other' }
  ] })
  const { app, page } = await launch(tempRepo({ 'main.js': CODE, '.vscode/launch.json': launchJson }), profileWithDebuggers())
  await openFile(page, 'main.js')
  await page.keyboard.press('F5')
  await expect(page.getByRole('option')).toHaveCount(3)
  await page.getByRole('option', { name: /^Works/ }).click()
  const log = page.getByRole('region', { name: 'Panel' })
  await expect(log).toContainText('done', { timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Start Debugging' })).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press('F5')
  await page.getByRole('option', { name: /^Fails/ }).click()
  await expect(log).toContainText('Meicode does not run preLaunchTask (build).')
  await expect(page.getByText('Could not debug Fails')).toBeVisible({ timeout: 15_000 })
  if (!REAL) await expect(log).toContainText('No luck')
  await expect(page.getByRole('button', { name: 'Start Debugging' })).toBeVisible()
  await app.close()
})

test('a program that prints a lot does not freeze the window, and closing it ends the program', async () => {
  const code = 'for (let i = 0; i < 20000; i++) console.log("line " + i)\nrequire("fs").writeFileSync("pid", String(process.pid))\nlet end = 1\n'
  const folder = tempRepo({ 'loud.js': code })
  const { app, page } = await launch(folder, profileWithDebuggers())
  await openFile(page, 'loud.js')
  await toLine(page, 3)
  await page.keyboard.press('F9')
  await page.keyboard.press('F5')
  await expect(page.getByRole('complementary', { name: 'Run and Debug' }).getByRole('status').first()).toHaveText('Paused', { timeout: 15_000 })
  await expect(page.locator('pre.log')).toContainText('line 19999')
  await app.close()
  if (!REAL) return
  const pid = Number(readFileSync(join(folder, 'pid'), 'utf8'))
  await expect.poll(() => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }).toBe(false)
})

test('a Python program', async () => {
  test.skip(!REAL, 'needs the real debugger')
  const { app, page } = await launch(tempRepo({ 'main.py': 'line = 1\nn = line + 1\nprint("done")\n' }), profileWithDebuggers())
  await openFile(page, 'main.py')
  await toLine(page, 2)
  await page.keyboard.press('F9')
  await page.keyboard.press('F5')
  const view = page.getByRole('complementary', { name: 'Run and Debug' })
  await expect(view.getByRole('status').first()).toHaveText('Paused', { timeout: 20_000 })
  await at(page, 2)
  await expect(view.getByRole('treeitem', { name: 'line: 1' })).toBeVisible()
  await page.keyboard.press('F5')
  await expect(page.getByRole('region', { name: 'Panel' })).toContainText('done')
  await app.close()
})
