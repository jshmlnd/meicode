import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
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

const steps = (...list: object[]) => ({ branches: [{ name: 'main' }], steps: list })
const stageEdit = async (dir: string, text: string) => {
  writeFileSync(join(dir, 'a.txt'), text)
  git(dir, 'add', 'a.txt')
}
const commit = async (page: Page, message: string) => {
  await showScm(page)
  await page.getByRole('textbox', { name: 'Commit message' }).fill(message)
  await page.getByRole('button', { name: 'Commit', exact: true }).click()
}

test('steps ask once, run in a terminal, and a required failure stops the commit', async () => {
  const dir = flowRepo(steps({ on: 'commit', run: 'node -e "process.exit(+require(\'fs\').existsSync(\'bad\'))"', required: true }), { 'a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await answers(app, 0) // Run. Asked once only.
  await stageEdit(dir, 'one')
  await commit(page, 'good')
  await expect(page.getByRole('textbox', { name: 'Commit message' })).toHaveValue('')
  await expect(page.getByRole('tab', { name: 'Workflow' })).toBeVisible()
  await expect(page.locator('.xterm-rows').last()).toContainText('process.exit')
  expect((await asked(app))[0]!.detail).toContain('process.exit(')
  writeFileSync(join(dir, 'bad'), '')
  await stageEdit(dir, 'two')
  await commit(page, 'refused')
  await expect(page.getByText(/Required step failed/)).toBeVisible()
  expect(git(dir, 'log', '-1', '--format=%s')).toBe('good')
  await expect(page.getByRole('button', { name: 'Commit', exact: true })).toBeEnabled()
  await app.close()
})

test('a stranger\'s steps: Cancel stops, Continue Without Steps runs nothing, and a changed command asks again', async () => {
  const flow = (n: number) => steps({ on: 'commit', run: `node -e "require('fs').writeFileSync('ran${n}','')"`, required: true })
  const dir = flowRepo(flow(1), { 'a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await answers(app, 2, 1, 0, 2) // Cancel; Continue Without Steps; Run; (changed) Cancel
  await stageEdit(dir, 'one')
  await commit(page, 'a')
  await expect.poll(async () => (await asked(app)).length).toBe(1)
  expect(git(dir, 'log', '-1', '--format=%s')).toBe('init')
  await commit(page, 'a')
  await expect.poll(() => git(dir, 'log', '-1', '--format=%s')).toBe('a')
  expect(existsSync(join(dir, 'ran1'))).toBe(false)
  await stageEdit(dir, 'two')
  await commit(page, 'b')
  await expect.poll(() => git(dir, 'log', '-1', '--format=%s')).toBe('b')
  expect(existsSync(join(dir, 'ran1'))).toBe(true)
  writeFileSync(join(dir, '.meicode/workflow.json'), JSON.stringify(flow(2)))
  await stageEdit(dir, 'three')
  await commit(page, 'c')
  await expect.poll(async () => (await asked(app)).length).toBe(4)
  expect(existsSync(join(dir, 'ran2'))).toBe(false)
  await app.close()
})

test('an optional failure warns and goes on; a formatter\'s changes are committed', async () => {
  const dir = flowRepo(steps(
    { on: 'commit', run: 'node -e "process.exit(2)"', required: false },
    { on: 'commit', run: 'node -e "require(\'fs\').writeFileSync(\'a.txt\',\'formatted\')"', required: true }
  ), { 'a.txt': 'x\n', 'b.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await answers(app, 0)
  await stageEdit(dir, 'messy')
  writeFileSync(join(dir, 'b.txt'), 'not staged\n')
  await commit(page, 'fmt')
  await expect(page.getByText(/exit code 2/).first()).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => git(dir, 'show', 'HEAD:a.txt')).toBe('formatted')
  expect(git(dir, 'show', 'HEAD:b.txt')).toBe('x')
  await app.close()
})

for (const [how, stop] of Object.entries({
  'closing its terminal': (page: Page) => page.getByRole('button', { name: 'Kill Workflow terminal' }).click(),
  'Cancel in Source Control': (page: Page) => page.getByRole('button', { name: 'Cancel Commit' }).click(),
  'reloading the window': (page: Page) => page.reload()
})) {
  test(`stopping an optional step by ${how} stops the commit`, async () => {
    const dir = flowRepo(steps({ on: 'commit', run: 'node -e "setTimeout(()=>{},60000)"', required: false }), { 'a.txt': 'x\n' })
    const { app, page } = await launch(dir)
    await answers(app, 0)
    await stageEdit(dir, 'one')
    await commit(page, 'never')
    await expect(page.locator('.xterm-rows').last()).toContainText('setTimeout')
    await stop(page)
    await page.waitForTimeout(1000)
    await showScm(page) // a reload went back to Explorer
    expect(git(dir, 'log', '-1', '--format=%s')).toBe('init')
    await expect(page.getByRole('button', { name: 'Commit', exact: true })).toBeVisible()
    await app.close()
  })
}

test('push and merge steps', async () => {
  const dir = flowRepo({ ...BASIC, steps: [
    { on: 'push', run: 'node -e "process.exit(1)"', required: true },
    { on: 'merge', into: 'main', run: 'node -e "require(\'fs\').appendFileSync(\'a.txt\',\'!\')"', required: true }
  ] }, { 'a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await answers(app, 0, 0, 0) // Run (push); Merge; Run (merge)
  await showScm(page)
  await page.getByRole('button', { name: 'Push', exact: true }).click()
  await expect(page.getByText(/Required step failed/)).toBeVisible()
  git(dir, 'switch', '-c', 'feature/x')
  await expect(page.getByRole('button', { name: 'Branch feature/x' })).toBeVisible()
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(page.getByText(/steps changed files/)).toBeVisible()
  expect(git(dir, 'branch', '--show-current')).toBe('feature/x')
  await app.close()
})

test('a damaged database does not stop commits: steps just ask every time', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  writeFileSync(join(profile, 'meicode.db'), 'not a database '.repeat(100))
  const dir = flowRepo(steps({ on: 'commit', run: 'node -e "0"', required: true }), { 'a.txt': 'x\n' })
  const { app, page } = await launch(dir, profile)
  await answers(app, 0, 0)
  for (const m of ['one', 'two']) {
    await stageEdit(dir, m)
    await commit(page, m)
    await expect.poll(() => git(dir, 'log', '-1', '--format=%s')).toBe(m)
  }
  await app.close()
})

test('a message typed while a commit runs is kept', async () => {
  const dir = flowRepo(steps({ on: 'commit', run: 'node -e "setTimeout(()=>{},1500)"', required: true }), { 'a.txt': 'x' })
  const { app, page } = await launch(dir)
  await answers(app, 0)
  await stageEdit(dir, 'one')
  await commit(page, 'first')
  await expect(page.getByRole('button', { name: 'Cancel Commit' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Commit message' }).fill('next')
  await expect.poll(() => git(dir, 'log', '-1', '--format=%s')).toBe('first')
  await expect(page.getByRole('button', { name: 'Commit', exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Commit message' })).toHaveValue('next')
  await app.close()
})
