import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { type ElectronApplication, expect as baseExpect, type Page, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

test.setTimeout(90_000)
const expect = baseExpect.configure({ timeout: 15_000 })

const FAKE = resolve('e2e/fakeAdapter.mjs')
const PROGRAM = ['count = 1', 'print hello', '', 'count = 2', 'print <b>bold</b>', 'name = world', 'print done', ''].join('\n')

async function start(files: Record<string, string>, settings: object = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const bin = mkdtempSync(join(tmpdir(), 'meicode-bin-'))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ 'debug.jsDebugPath': FAKE, ...settings }))
  writeFileSync(join(bin, 'python.cmd'), `@node "${FAKE}" %*\r\n`)
  const log = join(bin, 'log.jsonl')
  const repo = tempRepo(files)
  const { app, page } = await launch(repo, profile, { PATH: `${bin};${process.env['PATH']}`, FAKE_LOG: log })
  await expect(page.getByRole('treeitem').first()).toBeVisible()
  const heard = (command: string) =>
    existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.heard === command) : []
  const pids = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.start) : []) as { start: number }[]
  return { repo, profile, app, page, heard, pids }
}
/** `ms`: how long the person takes. */
async function answer(app: ElectronApplication, response: number, ms = 0) {
  await app.evaluate(({ dialog }, [response, ms]) => {
    const said: string[] = ((globalThis as { said?: string[] }).said ??= [])
    dialog.showMessageBox = (async (_w: unknown, o: { message: string }) => {
      said.push(o.message)
      await new Promise((r) => setTimeout(r, ms))
      return { response }
    }) as never
  }, [response, ms] as const)
  return () => app.evaluate(() => (globalThis as { said?: string[] }).said ?? [])
}
async function openFile(page: Page, name: string) {
  await page.getByRole('treeitem', { name, exact: true }).click()
  await expect(page.getByRole('tab', { name, exact: true, selected: true })).toBeVisible()
  await page.locator('.code-view:not([hidden]) .view-lines').first().click()
}
const view = (page: Page) => page.getByRole('complementary', { name: 'Run and Debug' })
const bar = (page: Page) => view(page).getByRole('toolbar', { name: 'Debugger' })
const group = (page: Page, name: string) => view(page).getByRole('group', { name })
const output = (page: Page) => page.getByRole('log', { name: 'Debug Console' })
const margin = async (page: Page, line: number, button: 'left' | 'right' = 'left') => {
  const number = page.locator('.code-view:not([hidden]) .margin-view-overlays .line-numbers').filter({ hasText: new RegExp(`^${line}$`) }).first()
  const box = (await number.boundingBox())!
  const editor = (await page.locator('.code-view:not([hidden]) .margin').first().boundingBox())!
  await page.mouse.click(editor.x + 9, box.y + box.height / 2, { button })
}
/** The line the arrow is on. */
const arrowAt = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.code-view:not([hidden])')
    const arrow = view?.querySelector('.running-arrow')
    if (!arrow) return null
    const top = arrow.getBoundingClientRect().top
    const numbers = [...view!.querySelectorAll('.margin-view-overlays .line-numbers')]
    return Number(numbers.find((n) => Math.abs(n.getBoundingClientRect().top - top) < 5)?.textContent)
  })

test('without launch.json: a breakpoint, variables, stepping, watch, console and the end', async () => {
  const { app, page, heard, repo } = await start({ 'a.js': PROGRAM })
  await openFile(page, 'a.js')
  await answer(app, 1)
  await page.keyboard.press('F5')
  await page.waitForTimeout(500)
  expect(heard('initialize')).toHaveLength(0)
  const said = await answer(app, 0, 700)

  await margin(page, 6)
  await expect(page.locator('.code-view:not([hidden]) .breakpoint.bp')).toHaveCount(1)
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('F9')
  await expect(page.locator('.code-view:not([hidden]) .breakpoint')).toHaveCount(2)
  await page.keyboard.press('F9')
  await page.keyboard.press('Control+Shift+D')
  await expect(view(page)).toContainText('Debug a.js')
  await page.keyboard.press('F5')
  await page.keyboard.press('F5')

  await expect(bar(page).getByRole('button', { name: 'Continue' })).toBeEnabled()
  // One from the cancelled start above, one for the two F5 just pressed.
  expect((await said()).filter((q) => q.includes('Trust'))).toHaveLength(2)
  expect(heard('launch').filter((l) => !l.arguments.__pendingTargetId)).toHaveLength(1)
  expect((await said()).at(-1)).toContain('Trust this folder?')
  expect(heard('launch')[0]!.arguments).toMatchObject({ type: 'pwa-node', program: expect.stringMatching(/a\.js$/), console: 'internalConsole', outputCapture: 'std' })
  await expect.poll(() => arrowAt(page)).toBe(6)
  await expect(group(page, 'Call Stack')).toContainText('program · main paused')
  await expect(group(page, 'Call Stack')).toContainText('here a.js:6')
  await expect(group(page, 'Variables')).toContainText('count: 2')
  await group(page, 'Variables').getByRole('button', { name: /big/ }).click()
  await expect(group(page, 'Variables')).toContainText('99: 99')
  await group(page, 'Variables').getByRole('button', { name: 'Show 100 more' }).click()
  await expect(group(page, 'Variables')).toContainText('199: 199')
  await page.screenshot({ path: 'test-results/debug.png' })

  const watch = view(page).getByRole('textbox', { name: 'Add a watch' })
  await watch.fill('count')
  await watch.press('Enter')
  await watch.fill('nope')
  await watch.press('Enter')
  await expect(group(page, 'Watch')).toContainText('count: 2')
  await expect(group(page, 'Watch')).toContainText('nope is not defined')
  await group(page, 'Watch').getByRole('button', { name: 'Edit nope' }).click()
  await view(page).getByRole('textbox', { name: 'Name' }).fill('big')
  await page.keyboard.press('Enter')
  await expect(group(page, 'Watch')).toContainText('big: […]')

  const input = page.getByRole('textbox', { name: 'Evaluate' })
  await input.fill('count')
  await input.press('Enter')
  await expect(output(page)).toContainText('> count')
  await expect(output(page)).toContainText('<b>bold</b>')
  await input.press('ArrowUp')
  await expect(input).toHaveValue('count')

  await page.locator('.code-view:not([hidden]) .view-lines').first().click()
  await page.keyboard.press('F10')
  await expect.poll(() => arrowAt(page)).toBe(7)
  await expect(group(page, 'Watch')).toContainText('count: 2')
  await bar(page).getByRole('button', { name: 'Continue' }).click()
  await expect(bar(page)).toHaveCount(0)
  await expect(output(page)).toContainText('done')
  await expect.poll(() => arrowAt(page)).toBe(null)
  await expect(page.locator('.code-view:not([hidden]) .breakpoint.bp')).toHaveCount(1)
  await app.close()

  // Kept for the folder.
  const again = await launch(repo)
  await again.app.close()
})

test('a line without code says so', async () => {
  const { app, page } = await start({ 'a.js': 'count = 1\nloop\n\n' })
  await openFile(page, 'a.js')
  await margin(page, 3)
  await answer(app, 0)
  await page.keyboard.press('F5')
  const dot = page.locator('.code-view:not([hidden]) .bp-unverified')
  await expect(dot).toHaveCount(1)
  await dot.hover({ force: true })
  await expect(page.locator('.monaco-hover:visible').first()).toContainText('No code here.')
  await page.keyboard.press('Shift+F5')
  await expect(page.locator('.code-view:not([hidden]) .bp-unverified')).toHaveCount(0)
  await app.close()
})

test('breakpoints follow lines, take a condition and a message, and are kept', async () => {
  const { app, page, heard, repo, profile } = await start({ 'a.js': PROGRAM })
  await openFile(page, 'a.js')
  await margin(page, 7)
  await margin(page, 3)
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('meicode.breakpoints'))![1])).toContain('"line":8')
  await margin(page, 8, 'right')
  await page.getByRole('option', { name: /Edit Condition/ }).click()
  await page.getByRole('combobox').fill('count == 99')
  await page.keyboard.press('Enter')
  await expect(page.locator('.code-view:not([hidden]) .bp-condition')).toHaveCount(1)
  await margin(page, 4, 'right')
  await page.getByRole('option', { name: /Edit Log Message/ }).click()
  await page.getByRole('combobox').fill('count is {count}')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+s')
  await expect(page.locator('.tab-close.unsaved')).toHaveCount(0)
  await answer(app, 0)
  await page.locator('.code-view:not([hidden]) .view-lines').first().click()
  await page.keyboard.press('F5')
  // The condition is never true; the message is printed, on a line moved to one with code.
  await expect(output(page)).toContainText('count is 1')
  await expect(output(page)).toContainText('done')
  expect(heard('setBreakpoints')[0]!.arguments.breakpoints).toEqual([{ line: 8, condition: 'count == 99' }, { line: 4, logMessage: 'count is {count}' }])
  await page.keyboard.press('Control+Shift+D')
  await expect(group(page, 'Breakpoints')).toContainText('a.js:5')

  await page.getByRole('button', { name: 'Explorer', exact: true }).click()
  await page.getByRole('treeitem', { name: 'a.js', exact: true }).focus()
  await page.keyboard.press('F2')
  await page.getByRole('textbox', { name: 'Name' }).fill('b.js')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Shift+D')
  await expect(group(page, 'Breakpoints')).toContainText('b.js:5')
  await app.close()
  const again = await launch(repo, profile)
  await expect(again.page.getByRole('treeitem').first()).toBeVisible()
  await again.page.keyboard.press('Control+Shift+D')
  await expect(group(again.page, 'Breakpoints').getByRole('checkbox')).toHaveCount(2)
  await expect(group(again.page, 'Breakpoints')).toContainText('b.js:8')
  await group(again.page, 'Breakpoints').getByRole('button', { name: 'Remove All' }).click()
  await expect(group(again.page, 'Breakpoints').getByRole('checkbox')).toHaveCount(0)
  await again.app.close()
})

const CONFIGS = {
  configurations: [
    { name: 'Main', type: 'node', request: 'launch', program: '${workspaceFolder}/a.js', preLaunchTask: 'build' },
    { name: 'Py', type: 'debugpy', request: 'launch', program: '${workspaceFolder}/a.py', console: 'internalConsole' },
    { name: 'Pick', type: 'node', request: 'launch', program: '${input:file}' },
    { name: 'Web', type: 'chrome', request: 'launch' }
  ]
}

test('launch.json, python, exceptions, pause, stop and restart', async () => {
  const { app, page, heard, repo, pids } = await start({ '.vscode/launch.json': JSON.stringify(CONFIGS), 'a.js': 'loop\n', 'a.py': 'x = 1\nthrow\nprint after\n' })
  await openFile(page, 'a.js')
  await page.keyboard.press('Control+Shift+D')
  const select = view(page).getByRole('combobox', { name: 'Configuration' })
  await expect(select.locator('option')).toHaveText(['Main', 'Py', 'Pick'])
  await expect(view(page)).toContainText('"Web": the type chrome is not supported.')
  writeFileSync(join(repo, '.vscode/launch.json'), JSON.stringify({ configurations: [...CONFIGS.configurations, { name: 'New', type: 'node', request: 'launch', program: 'a.js' }] }))
  await expect(select.locator('option')).toHaveText(['Main', 'Py', 'Pick', 'New'])
  await page.locator('.code-view:not([hidden]) .view-lines').first().click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('print saved')
  const asked = await answer(app, 0)
  await app.evaluate(({ dialog }) => {
    const before = dialog.showMessageBox
    dialog.showMessageBox = (async (w: never, o: { message: string }) => (o.message.includes('task') ? { response: 1 } : before(w, o as never))) as never
  })
  await view(page).getByRole('button', { name: 'Start' }).click()
  await page.waitForTimeout(700)
  expect(heard('launch')).toHaveLength(0)
  await answer(app, 0)
  expect((await asked()).at(-1)).toBeDefined()
  await view(page).getByRole('button', { name: 'Start' }).click()
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeEnabled()
  expect(readFileSync(join(repo, 'a.js'), 'utf8')).toContain('print saved')
  await expect(page.getByRole('contentinfo')).toContainText('Debugging: Main (running)')
  await bar(page).getByRole('button', { name: 'Pause' }).click()
  await expect(bar(page).getByRole('button', { name: 'Continue' })).toBeEnabled()
  await bar(page).getByRole('button', { name: 'Restart' }).click()
  await expect.poll(() => heard('launch').filter((l) => !l.arguments.__pendingTargetId)).toHaveLength(2)
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeEnabled()
  await page.keyboard.press('Shift+F5')
  await expect(bar(page)).toHaveCount(0)
  for (const { start } of pids()) await expect.poll(() => isAlive(app, start)).toBe(false)

  await select.selectOption('Pick')
  await view(page).getByRole('button', { name: 'Start' }).click()
  await expect(view(page).getByRole('alert')).toContainText('${input:file}')

  await select.selectOption('Py')
  writeFileSync(join(repo, 'a.py'), 'x = 1\nthrow\nprint after\n')
  await view(page).getByRole('button', { name: 'Start' }).click()
  await expect(group(page, 'Call Stack')).toContainText('MainThread paused')
  await expect(output(page)).toContainText('Boom')
  await expect(page.getByRole('tab', { name: 'a.py', exact: true, selected: true })).toBeVisible()
  await expect(group(page, 'Call Stack')).toContainText('internal no source')
  await expect(group(page, 'Breakpoints').getByRole('checkbox', { name: 'Uncaught Exceptions' })).toBeChecked()
  await group(page, 'Breakpoints').getByRole('checkbox', { name: 'All Exceptions' }).check()
  await expect.poll(() => heard('setExceptionBreakpoints').at(-1)!.arguments).toEqual({ filters: ['uncaught', 'all'] })
  await page.keyboard.press('F5')
  await expect(output(page)).toContainText('after')
  await app.close()
})
const isAlive = (app: ElectronApplication, pid: number) =>
  app.evaluate((_e, pid) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }, pid)

test('missing adapter, an untrusted folder, a terminal, and a window that closes', async () => {
  const { app, page, pids } = await start({ '.vscode/launch.json': JSON.stringify({ configurations: [{ name: 'Term', type: 'node', request: 'launch', program: 'a.js', console: 'integratedTerminal' }] }), 'a.js': 'loop\n' }, { 'debug.jsDebugPath': null })
  await page.keyboard.press('Control+Shift+D')
  await answer(app, 0)
  await view(page).getByRole('button', { name: 'Start' }).click()
  await expect(view(page).getByRole('alert')).toContainText('debug.jsDebugPath')
  await view(page).getByRole('button', { name: 'Open Settings' }).click()
  await expect(page.getByRole('tab', { name: 'settings.json', selected: true })).toBeVisible()
  await page.evaluate((path) => window.meicode.settings.set('debug.jsDebugPath', path), FAKE)
  await view(page).getByRole('button', { name: 'Start' }).click()
  await expect(page.getByRole('tab', { name: 'Debug', exact: true, selected: true })).toBeVisible()
  await expect(page.locator('.terminal-host:not([hidden])')).toBeVisible()
  await page.waitForTimeout(800)
  await page.locator('.terminal-host:not([hidden])').click()
  await page.keyboard.type('hi there\n')
  await expect(page.locator('.terminal-host:not([hidden]) .xterm-rows')).toContainText('typed hi there')

  // A folder that is no longer trusted runs nothing.
  await page.evaluate(() => window.meicode.lsp.trust(false))
  expect(await page.evaluate(() => window.meicode.debug.start('js'))).toBe('untrusted')
  for (const { start } of pids()) await expect.poll(() => isAlive(app, start)).toBe(false)
  await expect(view(page).getByRole('alert')).toContainText('This folder is not trusted any more.')

  await page.evaluate(() => window.meicode.lsp.trust(true))
  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.meicode.workspace.newWindow())
  const second = await opened
  await view(page).getByRole('button', { name: 'Start' }).click()
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeEnabled()
  await second.close()
  await expect(bar(page)).toBeVisible()
  const running = pids().at(-1)!.start
  expect(await isAlive(app, running)).toBe(true)
  await page.reload()
  await expect.poll(() => isAlive(app, running)).toBe(false)
  await app.close()
})
