import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { type ElectronApplication, expect, type Page, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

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

async function open(env: Record<string, string> = {}, withCli = true) {
  const folder = tempRepo({ 'a.txt': 'x\n', '.devcontainer/devcontainer.json': '{ // dev\n "name": "Fake Box" }\n' })
  const log = join(mkdtempSync(join(tmpdir(), 'dc-log-')), 'calls.jsonl')
  const path = withCli ? [cliOn(), process.env['PATH']].join(delimiter) : (process.env['PATH'] ?? '')
  const launched = await launch(folder, undefined, { PATH: path, FAKE_DC_LOG: log, FAKE_DC_SH: SH, ...env })
  await expect(launched.page.getByRole('tree')).toBeVisible()
  return { ...launched, folder, calls: () => readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('[')).map((l) => JSON.parse(l) as string[]) }
}

const title = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getTitle())
const command = async (page: Page, name: string) => {
  await page.keyboard.press('Control+Shift+P')
  await page.getByRole('combobox').fill(`>${name}`)
  await page.keyboard.press('Enter')
}

test('a folder with a devcontainer.json offers to reopen; the container starts, the window reloads inside it, and a terminal runs there', async () => {
  const { app, page, calls } = await open()
  const offer = page.getByRole('button', { name: 'Reopen in Container' })
  await expect(offer).toBeVisible()
  await offer.click()
  await expect(page.getByRole('button', { name: 'Dev Container: Fake Box' })).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => title(app)).toContain('[Dev Container: Fake Box]')
  expect(calls()[0]!.slice(0, 1)).toEqual(['up'])

  await page.keyboard.press('Control+`')
  const rows = page.locator('.terminal-host:not([hidden]) .xterm-rows')
  await expect.poll(() => calls().some((c) => c[0] === 'exec'), { timeout: 15_000 }).toBe(true)
  await page.keyboard.type('echo in-%MEICODE_IN_CONTAINER%-x')
  await page.keyboard.press('Enter')
  await expect(rows).toContainText('in-1-x', { timeout: 20_000 })
  // The shell was started by the CLI, in the container's folder.
  expect(calls().find((c) => c[0] === 'exec')).toEqual(expect.arrayContaining(['--', 'sh', '-c']))
  await app.close()
})

test('Reopen Locally returns to a plain window', async () => {
  const { app, page } = await open()
  await page.getByRole('button', { name: 'Reopen in Container' }).click()
  await expect(page.getByRole('button', { name: 'Dev Container: Fake Box' })).toBeVisible({ timeout: 30_000 })
  await command(page, 'Reopen Locally')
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
