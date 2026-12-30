import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { type ElectronApplication, expect, type Page, test } from '@playwright/test'
import { command, launch, tempRepo } from './fixtures'

test.setTimeout(90_000)

const FAKE = resolve('e2e/fakeDevcontainer.mjs')
// Git for Windows brings an sh; it stands in for the container's.
const SH = join(dirname(execFileSync('where', ['git']).toString().split(/\r?\n/).find((l) => /\\cmd\\git\.exe$/i.test(l))!), '..', 'bin', 'sh.exe')

/** A folder on the PATH that holds the fake CLI the way npm lays the real one out. */
function cliOn(): string {
  const bin = mkdtempSync(join(tmpdir(), 'dc-bin-'))
  mkdirSync(join(bin, 'node_modules', '@devcontainers', 'cli'), { recursive: true })
  writeFileSync(join(bin, 'devcontainer.cmd'), '@echo off\r\n')
  writeFileSync(join(bin, 'node_modules', '@devcontainers', 'cli', 'devcontainer.js'), readFileSync(FAKE))
  return bin
}

async function open(env: Record<string, string> = {}, withCli = true, files: Record<string, string> = {}, answer = 0) {
  const folder = tempRepo({ ...files, 'a.txt': 'x\n', '.devcontainer/devcontainer.json': '{ // dev\n "name": "Fake Box" }\n' })
  const log = join(mkdtempSync(join(tmpdir(), 'dc-log-')), 'calls.jsonl')
  const path = withCli ? [cliOn(), process.env['PATH']].join(delimiter) : (process.env['PATH'] ?? '')
  const launched = await launch(folder, undefined, { PATH: path, FAKE_DC_LOG: log, FAKE_DC_SH: SH, ...env })
  await expect(launched.page.getByRole('treeitem', { name: 'a.txt' })).toBeVisible()
  // Whether the folder is trusted.
  await launched.app.evaluate(({ dialog }, response) => {
    const said: string[] = ((globalThis as { said?: string[] }).said = [])
    dialog.showMessageBox = (async (_w: unknown, o: { message: string }) => (said.push(o.message), { response })) as never
  }, answer)
  return { ...launched, folder, calls: () => (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n').filter((l) => l.startsWith('[')).map((l) => JSON.parse(l) as string[]) }
}

/** The item in the status bar. */
const inBox = (page: Page) => page.getByRole('button', { name: /^Dev Container: Fake Box/ })
const title = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getTitle())

test('a folder with a devcontainer.json offers to reopen; the container starts, the window reloads inside it, and a terminal runs there', async () => {
  const { app, page, calls } = await open()
  const offer = page.getByRole('button', { name: 'Reopen in Container' })
  await expect(offer).toBeVisible()
  await offer.click()
  await expect(inBox(page)).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => title(app)).toContain('[Dev Container: Fake Box]')
  expect(calls()[0]!.slice(0, 1)).toEqual(['up'])

  await expect(page.getByRole('button', { name: /^meicode-repo-\w+ ?Dev Container: Fake Box/ })).toBeVisible()
  await page.keyboard.press('Control+`')
  const rows = page.locator('.terminal-host:not([hidden]) .xterm-rows')
  await expect.poll(() => calls().some((c) => c[0] === 'exec'), { timeout: 15_000 }).toBe(true)
  await page.keyboard.type('echo in-%MEICODE_IN_CONTAINER%-x')
  await page.keyboard.press('Enter')
  await expect(rows).toContainText('in-1-x', { timeout: 20_000 })
  // The shell was started by the CLI, in the container's folder.
  expect(calls().find((c) => c[0] === 'exec')).toEqual(expect.arrayContaining(['--', 'sh', '-c']))
  // What runs inside the container cannot be seen from here, so closing always asks.
  await page.getByRole('button', { name: 'Kill terminal 1' }).click()
  await page.getByRole('alertdialog', { name: 'Close Terminal 1?' }).getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('tab', { name: 'Terminal 1' })).toHaveCount(0)
  await app.close()
})

test('Reopen Locally returns to a plain window', async () => {
  const { app, page } = await open()
  await page.getByRole('button', { name: 'Reopen in Container' }).click()
  await inBox(page).click({ timeout: 30_000 })
  await page.getByRole('option', { name: 'Reopen Locally' }).click()
  await expect(page.getByRole('button', { name: 'Reopen in Container' })).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => title(app)).not.toContain('Dev Container')
  await app.close()
})

test('a CLI that fails leaves the window as it was and says why', async () => {
  const { app, page } = await open({ FAKE_DC_FAIL: 'The image could not be built' })
  await page.getByRole('button', { name: 'Reopen in Container' }).click()
  await expect(page.getByText('The image could not be built')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Reopen in Container' })).toBeVisible()
  expect(await title(app)).not.toContain('Dev Container')
  await app.close()
})

test('Docker not running is said in words, and a missing CLI says how to install it', async () => {
  const docker = await open({ FAKE_DC_MISSING_DOCKER: '1' })
  await docker.page.getByRole('button', { name: 'Reopen in Container' }).click()
  await expect(docker.page.getByText('Docker does not seem to be running')).toBeVisible({ timeout: 30_000 })
  await docker.app.close()
  const none = await open({}, false)
  await none.page.getByRole('button', { name: 'Reopen in Container' }).click()
  await expect(none.page.getByText('npm install -g @devcontainers/cli')).toBeVisible({ timeout: 30_000 })
  await none.app.close()
})

test('a folder is trusted before its container starts, once', async () => {
  const { app, page, calls } = await open({}, true, {}, 1)
  const offer = page.getByRole('button', { name: 'Reopen in Container' })
  await offer.click()
  await expect.poll(() => app.evaluate(() => (globalThis as { said?: string[] }).said!.join())).toContain('can run commands on this computer')
  await expect(offer).toBeVisible()
  expect(calls()).toEqual([])
  await app.evaluate(({ dialog }) => void (dialog.showMessageBox = (async () => ({ response: 0 })) as never))
  await offer.click()
  await inBox(page).click({ timeout: 30_000 })
  await page.getByRole('option', { name: 'Reopen Locally' }).click()
  await expect(offer).toBeVisible({ timeout: 30_000 })
  await app.evaluate(({ dialog }) => void (dialog.showMessageBox = (async () => { throw new Error('asked again') }) as never))
  await offer.click()
  await expect(inBox(page)).toBeVisible({ timeout: 30_000 })
  await app.close()
})

test('Cancel at unsaved changes keeps the window as it was', async () => {
  const { app, page } = await open()
  await app.evaluate(({ dialog }) => void (dialog.showMessageBoxSync = () => 1))
  await page.getByRole('treeitem', { name: 'a.txt' }).dblclick()
  await page.locator('.view-line').first().click()
  await page.keyboard.type('typed ')
  await page.getByRole('button', { name: 'Reopen in Container' }).click()
  await expect(page.getByText('Starting dev container…').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reopen in Container' })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.view-lines')).toContainText('xtyped')
  expect(await page.evaluate(() => window.meicode.container.state())).toEqual({ config: 'Fake Box', inside: null, busy: false })
  await app.evaluate(({ dialog }) => void (dialog.showMessageBoxSync = () => 0))
  await app.close()
})

test('a language server runs in the container, and speaks of the files by its paths', async () => {
  const bin = mkdtempSync(join(tmpdir(), 'dc-server-'))
  writeFileSync(join(bin, 'script.json'), '{}')
  const css = join(bin, 'css.mjs')
  writeFileSync(css, `process.argv.splice(2, 0, ${JSON.stringify(bin)}, 'css')\nawait import(${JSON.stringify(pathToFileURL(resolve('e2e/fakeServer.mjs')).href)})\n`)
  const { app, page, folder } = await open({ FAKE_DC_PROGRAMS: JSON.stringify({ 'vscode-css-language-server': css }) }, true, { 'src/a b.css': 'BAD {}\n' })
  await page.getByRole('button', { name: 'Reopen in Container' }).click()
  await expect(inBox(page)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('treeitem', { name: 'src' }).click()
  await page.getByRole('treeitem', { name: 'a b.css' }).dblclick()
  await page.getByRole('button', { name: /^1 error/ }).click({ timeout: 20_000 })
  const panel = page.getByRole('region', { name: 'Panel' })
  await expect(panel).toContainText('BAD is not good')
  await expect(panel).toContainText('a b.css')
  const heard = readFileSync(join(bin, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  expect(heard.find((m) => m.method === 'textDocument/didOpen').params.textDocument.uri).toBe(`file:///workspaces/${basename(folder)}/src/a%20b.css`)
  await app.close()
})

test('Python is debugged in the container: breakpoints and frames go by its paths', async () => {
  const python = resolve('e2e/fakeDebugpy.cjs')
  const { app, page, calls } = await open({ FAKE_DC_PROGRAMS: JSON.stringify({ python3: python }) }, true, { 'main.py': 'a = 1\nb = 2\nc = 3\n' })
  await page.getByRole('button', { name: 'Reopen in Container' }).click()
  await expect(inBox(page)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('treeitem', { name: 'main.py' }).dblclick()
  await page.locator('.view-line').first().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('F9')
  await page.keyboard.press('F5')
  const view = page.getByRole('complementary', { name: 'Run and Debug' })
  await expect(view.getByRole('status').first()).toHaveText('Paused', { timeout: 20_000 })
  await expect(view.getByRole('tree', { name: 'Call stack' }).getByRole('treeitem').first()).toContainText('main.py:2')
  expect(calls().some((c) => c.join(' ').endsWith(`${python} -m debugpy.adapter`))).toBe(true)
  await page.keyboard.press('Shift+F5')
  await expect(view.getByRole('status')).toHaveCount(0)
  await app.close()
})

test('JavaScript in the container says that it cannot be debugged there yet', async () => {
  const { app, page } = await open({}, true, { 'main.js': 'let a = 1\n' })
  await page.getByRole('button', { name: 'Reopen in Container' }).click()
  await expect(inBox(page)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('treeitem', { name: 'main.js' }).dblclick()
  await page.locator('.view-line').first().click()
  await page.keyboard.press('F5')
  await expect(page.getByText('JavaScript debugging is not available in a dev container yet.').first()).toBeVisible()
  await app.close()
})
