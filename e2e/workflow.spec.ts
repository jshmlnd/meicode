import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type ElectronApplication, expect, type Page, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()

const showScm = async (page: Page) => {
  // Keys pressed before the page has started are lost.
  await expect(page.getByRole('button', { name: /^Branch / })).toBeVisible()
  await page.keyboard.press('Control+Shift+G')
}

const flowRepo = (flow: object, files: Record<string, string> = {}) =>
  tempRepo({ ...files, '.meicode/workflow.json': JSON.stringify(flow) })

type Asked = { message: string; detail?: string }[]
const answers = (app: ElectronApplication, ...replies: number[]) =>
  app.evaluate(({ dialog }, replies) => {
    const asked: Asked = []
    Object.assign(globalThis, { asked })
    dialog.showMessageBox = (async (_w: unknown, o: Asked[number]) => {
      asked.push({ message: o.message, detail: o.detail })
      if (replies.length === 0) throw new Error(`Not expected: ${o.message}`)
      return { response: replies.shift() }
    }) as never
  }, replies)
const asked = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { asked: Asked }).asked)

const BASIC = {
  branches: [{ name: 'main', protected: true }, { name: 'feature/*' }, { name: 'bugfix/*' }],
  edges: [{ from: 'feature/*', to: 'main' }, { from: 'bugfix/*', to: 'main' }]
}

test('start a feature, finish it', async () => {
  const dir = flowRepo(BASIC, { 'a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await expect(page.getByRole('button', { name: 'Branch main' })).toBeVisible()
  await showScm(page)
  await page.getByRole('button', { name: 'Start…' }).click()
  await page.getByRole('option', { name: 'feature/*' }).click()
  await page.getByRole('combobox').fill('login page')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Branch feature/login-page' })).toBeVisible()
  writeFileSync(join(dir, 'a.txt'), 'work\n')
  git(dir, 'commit', '-am', 'work')

  await answers(app, 1, 0) // Cancel, then Merge
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect.poll(async () => (await asked(app)).length).toBe(1)
  expect(git(dir, 'branch', '--show-current')).toBe('feature/login-page')
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Branch main' })).toBeVisible()
  expect((await asked(app))[1]!.message).toContain('feature/login-page into main')
  expect(git(dir, 'show', 'main:a.txt')).toBe('work')
  await app.close()
})

test('committing onto a protected branch warns', async () => {
  const dir = flowRepo(BASIC, { 'a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await answers(app, 1, 0) // Cancel, then Commit Anyway
  writeFileSync(join(dir, 'a.txt'), 'changed\n')
  git(dir, 'add', '-A')
  await showScm(page)
  await page.getByRole('textbox', { name: 'Commit message' }).fill('direct')
  const button = page.getByRole('button', { name: 'Commit', exact: true })
  await button.click()
  await expect.poll(async () => (await asked(app)).length).toBe(1)
  await expect(button).toBeEnabled()
  expect(git(dir, 'log', '-1', '--format=%s')).toBe('init')
  await expect(page.getByRole('textbox', { name: 'Commit message' })).toHaveValue('direct')
  await button.click()
  await expect(page.getByRole('textbox', { name: 'Commit message' })).toHaveValue('')
  expect(git(dir, 'log', '-1', '--format=%s')).toBe('direct')
  await app.close()
})

test('without a workflow, commits are never asked about and Start says what is missing', async () => {
  const dir = tempRepo({ 'a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await answers(app) // any dialog fails the test
  writeFileSync(join(dir, 'a.txt'), 'changed\n')
  git(dir, 'add', '-A')
  await showScm(page)
  await page.getByRole('textbox', { name: 'Commit message' }).fill('plain')
  await page.getByRole('button', { name: 'Commit', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Commit message' })).toHaveValue('')
  await page.getByRole('button', { name: 'Start…' }).click()
  await expect(page.getByText('This repository has no workflow yet.')).toBeVisible()
  await app.close()
})

test('a repo opened on a subfolder still follows its workflow; a broken one asks and does not block', async () => {
  const dir = flowRepo(BASIC, { 'sub/a.txt': 'x\n' })
  const { app, page } = await launch(join(dir, 'sub'))
  await answers(app, 0, 0) // Commit Anyway; Continue Without It
  const commit = async (text: string) => {
    writeFileSync(join(dir, 'sub/a.txt'), text)
    git(dir, 'add', '-A')
    await page.getByRole('textbox', { name: 'Commit message' }).fill(text)
    await page.getByRole('button', { name: 'Commit', exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Commit message' })).toHaveValue('')
  }
  await showScm(page)
  await commit('one')
  writeFileSync(join(dir, '.meicode/workflow.json'), '{')
  await commit('two')
  const log = await asked(app)
  expect(log[0]!.message).toContain('main is protected')
  expect(log[1]!.message).toContain('not valid JSON')
  expect(git(dir, 'log', '-1', '--format=%s')).toBe('two')
  await app.close()
})
