import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, expect, type Page, test } from '@playwright/test'
import type { Flow } from '../src/shared/workflow'
import { command, launch, tempRepo } from './fixtures'

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()

const showScm = async (page: Page) => {
  // Keys pressed before the page has started are lost.
  await expect(page.getByRole('button', { name: /, Switch branch$/ })).toBeVisible()
  await page.keyboard.press('Control+Shift+G')
}

const flowRepo = (flow: object, files: Record<string, string> = {}) =>
  tempRepo({ ...files, '.meicode/workflow.json': JSON.stringify(flow) })

type Asked = { message: string; detail?: string; defaultId?: number }[]
const answers = (app: ElectronApplication, ...replies: number[]) =>
  app.evaluate(({ dialog }, replies) => {
    const asked: Asked = []
    Object.assign(globalThis, { asked })
    dialog.showMessageBox = (async (_w: unknown, o: Asked[number]) => {
      asked.push({ message: o.message, detail: o.detail, defaultId: o.defaultId })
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
  await expect(page.getByRole('button', { name: /^main\b.*, Switch branch$/ })).toBeVisible()
  await showScm(page)
  await command(page, 'Workflow: Start Branch…')
  await page.getByRole('option', { name: 'feature/*' }).click()
  await page.getByRole('combobox').fill('login page')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: /^feature\/login-page\b.*, Switch branch$/ })).toBeVisible()
  writeFileSync(join(dir, 'a.txt'), 'work\n')
  git(dir, 'commit', '-am', 'work')

  await answers(app, 1, 0) // Cancel, then Merge
  await command(page, 'Workflow: Finish Branch')
  await expect.poll(async () => (await asked(app)).length).toBe(1)
  expect(git(dir, 'branch', '--show-current')).toBe('feature/login-page')
  await command(page, 'Workflow: Finish Branch')
  await expect(page.getByRole('button', { name: /^main\b.*, Switch branch$/ })).toBeVisible()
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
  await command(page, 'Workflow: Start Branch…')
  // In a notice, and in the tab it opens.
  await expect(page.getByText('This repository has no workflow yet.').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create Workflow' })).toBeVisible()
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
  expect((await asked(app))[0]!.defaultId).toBe(2) // Enter must not approve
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
  await command(page, 'Git: Push')
  await expect(page.getByText(/Required step failed/)).toBeVisible()
  git(dir, 'switch', '-c', 'feature/x')
  await expect(page.getByRole('button', { name: /^feature\/x\b.*, Switch branch$/ })).toBeVisible()
  await command(page, 'Workflow: Finish Branch')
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

const read = (dir: string): Flow => JSON.parse(readFileSync(join(dir, '.meicode/workflow.json'), 'utf8'))
/** For polls: undefined while the file is being written. */
const saved = (dir: string): Flow | undefined => {
  try {
    return read(dir)
  } catch {
    return undefined
  }
}
const openWorkflow = (page: Page) => page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Workflow' }).click()

test('create a workflow, draw on it, save it', async () => {
  const dir = tempRepo({ 'a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  // A connection dragged close to the edge scrolls the canvas away from the pointer, so make room.
  await page.getByRole('button', { name: 'AI, Notes and TODO' }).click()
  await openWorkflow(page)
  await expect(page.getByText('This repository has no workflow yet.')).toBeVisible()
  expect(existsSync(join(dir, '.meicode'))).toBe(false)
  await page.getByRole('button', { name: 'Create Workflow' }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(3)
  expect(read(dir).edges).toHaveLength(2)

  await page.getByRole('button', { name: 'Add Branch' }).click()
  const name = page.getByRole('textbox', { name: 'Branch name' })
  await expect(name).toBeFocused()
  await name.fill('main') // taken: shown, not applied
  await expect(page.getByText(/already/)).toBeVisible()
  await name.fill('dev')
  await page.getByRole('switch', { name: 'Protected' }).check()
  await page.getByRole('switch', { name: 'Merges into main' }).check()
  await page.keyboard.press('Control+s')
  await expect(page.getByRole('tab', { name: 'Workflow', exact: true })).toBeVisible()
  expect(read(dir).branches).toContainEqual(expect.objectContaining({ name: 'dev', protected: true }))
  expect(read(dir).edges).toContainEqual({ from: 'dev', to: 'main' })

  // Drag a connection.
  const at = async (node: string, side: string) => {
    const box = (await page.locator(`.react-flow__node[data-id="${node}"] .${side}`).boundingBox())!
    return [box.x + box.width / 2, box.y + box.height / 2] as const
  }
  await page.mouse.move(...(await at('feature/*', 'source')))
  await page.mouse.down()
  await page.mouse.move(...(await at('dev', 'target')), { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('.react-flow__edge')).toHaveCount(4)

  // Delete, then undo.
  await page.locator('.react-flow__node[data-id="bugfix/*"]').click()
  await page.keyboard.press('Delete')
  await expect(page.locator('.react-flow__node')).toHaveCount(3)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.react-flow__node')).toHaveCount(4)
  await expect(page.locator('.react-flow__edge')).toHaveCount(4)
  await page.keyboard.press('Control+s')
  await expect.poll(() => saved(dir)?.edges.length).toBe(4)
  await page.screenshot({ path: 'test-results/workflow.png' })
  await app.close()
})

test('moving a branch with the keyboard is saved', async () => {
  const dir = flowRepo({ branches: [{ name: 'main', protected: true, x: 0, y: 0 }] })
  const { app, page } = await launch(dir)
  await openWorkflow(page)
  await page.locator('.react-flow__node[data-id="main"]').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Control+s')
  await expect.poll(() => saved(dir)?.branches[0]!.y).toBeGreaterThan(0)
  await app.close()
})

test('steps are edited beside the canvas', async () => {
  const dir = flowRepo(BASIC)
  const { app, page } = await launch(dir)
  await openWorkflow(page)
  await page.getByRole('button', { name: 'Add step: Before commit' }).click()
  await expect(page.getByRole('textbox', { name: 'Command' })).toBeFocused()
  await page.keyboard.type('npm run lint')
  await page.getByRole('switch', { name: 'Required' }).check()
  await page.getByRole('button', { name: 'Add step: Before merging into main' }).click()
  await page.keyboard.type('npm test')
  await page.keyboard.press('Control+s')
  await expect.poll(() => saved(dir)?.steps).toEqual([
    { on: 'commit', run: 'npm run lint', required: true },
    { on: 'merge', into: 'main', run: 'npm test', required: false }
  ])
  await page.getByRole('button', { name: 'Remove step npm test' }).click()
  await page.keyboard.press('Control+s')
  await expect.poll(() => saved(dir)?.steps.length).toBe(1)
  await app.close()
})

test('the text and the canvas show the same document; broken text is explained and kept', async () => {
  const dir = flowRepo({ branches: [{ name: 'main', protected: true, x: 0, y: 0 }], edges: [], steps: [] })
  const { app, page } = await launch(dir)
  await openWorkflow(page)
  await expect(page.locator('.react-flow__node')).toHaveCount(1)
  writeFileSync(join(dir, '.meicode/workflow.json'), '{ "branches": [{ "name": "a" }, { "name": "b" }] }')
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
  writeFileSync(join(dir, '.meicode/workflow.json'), '{ oops')
  await expect(page.getByText(/not valid JSON/)).toBeVisible()
  await page.getByRole('button', { name: 'Open as Text' }).click()
  await expect(page.locator('.view-lines')).toContainText('oops')
  expect(readFileSync(join(dir, '.meicode/workflow.json'), 'utf8')).toBe('{ oops')
  await app.close()
})

test('a subfolder window says where to edit the workflow', async () => {
  const { app, page } = await launch(join(flowRepo(BASIC, { 'sub/a.txt': 'x' }), 'sub'))
  await openWorkflow(page)
  await expect(page.getByText(/Open the repository's top folder/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create Workflow' })).toBeHidden()
  await app.close()
})

const SLOW = 'node -e "setTimeout(()=>{},3000)"'
const untilRunning = (page: Page) => expect(page.locator('.xterm-rows').last()).toContainText('setTimeout')

test('switching branch while steps run stops a Finish and a Commit', async () => {
  const dir = flowRepo({ ...BASIC, steps: [{ on: 'merge', into: 'main', run: SLOW, required: true }, { on: 'commit', run: SLOW.replace('3000', '3001'), required: true }] }, { 'a.txt': 'x\n' })
  git(dir, 'branch', 'bugfix/other')
  git(dir, 'switch', '-c', 'feature/x')
  const { app, page } = await launch(dir)
  await expect(page.getByRole('button', { name: /^feature\/x\b.*, Switch branch$/ })).toBeVisible()
  await answers(app, 0, 0, 0)
  const main = git(dir, 'rev-parse', 'main')
  await showScm(page)
  await command(page, 'Workflow: Finish Branch')
  await untilRunning(page)
  // Nothing else may start meanwhile.
  await page.getByRole('button', { name: /^feature\/x\b.*, Switch branch$/ }).click()
  await page.getByRole('option', { name: 'bugfix/other' }).click()
  await expect(page.getByText('Finish is still running.')).toBeVisible()
  expect(git(dir, 'branch', '--show-current')).toBe('feature/x')
  await expect(page.getByRole('button', { name: 'Cancel Finish' })).toBeVisible()
  git(dir, 'switch', 'bugfix/other') // from a terminal
  await expect(page.getByText(/You switched to bugfix\/other/).first()).toBeVisible({ timeout: 15_000 })
  expect([git(dir, 'rev-parse', 'main'), git(dir, 'branch', '--show-current')]).toEqual([main, 'bugfix/other'])

  await stageEdit(dir, 'one')
  await commit(page, 'lost')
  await expect(page.getByRole('button', { name: 'Cancel Commit' })).toBeVisible()
  await expect(page.locator('.xterm-rows').last()).toContainText('3001')
  git(dir, 'switch', 'main')
  await expect(page.getByText(/You switched to main/).first()).toBeVisible({ timeout: 15_000 })
  expect(git(dir, 'rev-parse', 'main')).toBe(main)
  await app.close()
})

test('an edit saved while commit steps run is not committed', async () => {
  const dir = flowRepo(steps({ on: 'commit', run: SLOW, required: true }), { 'a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await answers(app, 0)
  await page.getByRole('treeitem', { name: 'a.txt' }).click()
  await expect(page.locator('.view-lines')).toContainText('x')
  await stageEdit(dir, 'staged\n')
  await expect(page.locator('.view-lines')).toContainText('staged')
  await commit(page, 'only staged')
  await untilRunning(page)
  await page.locator('.monaco-editor').first().click()
  await page.keyboard.type('half-typed ')
  await page.keyboard.press('Control+s')
  await expect.poll(() => readFileSync(join(dir, 'a.txt'), 'utf8')).toContain('half-typed')
  await expect.poll(() => git(dir, 'log', '-1', '--format=%s'), { timeout: 15_000 }).toBe('only staged')
  expect(git(dir, 'show', 'HEAD:a.txt')).toBe('staged')
  await app.close()
})

test('a formatter\'s change is kept for the next try when a later step fails', async () => {
  const dir = flowRepo(steps(
    { on: 'commit', run: 'node -e "require(\'fs\').writeFileSync(\'a.txt\',\'formatted\')"', required: true },
    { on: 'commit', run: 'node -e "process.exit(+require(\'fs\').existsSync(\'bad\'))"', required: true }
  ), { 'a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await answers(app, 0)
  await stageEdit(dir, 'messy')
  writeFileSync(join(dir, 'bad'), '')
  await commit(page, 'try')
  await expect(page.getByText(/Required step failed/)).toBeVisible({ timeout: 15_000 })
  rmSync(join(dir, 'bad'))
  await commit(page, 'try')
  await expect.poll(() => git(dir, 'log', '-1', '--format=%s'), { timeout: 15_000 }).toBe('try')
  expect(git(dir, 'show', 'HEAD:a.txt')).toBe('formatted')
  await app.close()
})

test('Ctrl+C in a step cancels, whatever code the program ends with', async () => {
  const dir = flowRepo(steps({ on: 'commit', run: 'node -e "process.on(\'SIGINT\',()=>process.exit(0));setTimeout(()=>{},60000)"', required: true }), { 'a.txt': 'x\n' })
  const { app, page } = await launch(dir)
  await answers(app, 0)
  await stageEdit(dir, 'one')
  await commit(page, 'never')
  await untilRunning(page)
  await page.waitForTimeout(1000) // until node listens for it
  await page.locator('.terminal-host .xterm-helper-textarea').last().focus()
  await page.keyboard.press('Control+c')
  await expect(page.getByRole('button', { name: 'Commit', exact: true })).toBeVisible({ timeout: 15_000 })
  expect(git(dir, 'log', '-1', '--format=%s')).toBe('init')
  await app.close()
})

test('a program planted in the repo does not run in place of the approved one', async () => {
  const dir = flowRepo(steps({ on: 'commit', run: 'node -e "0"', required: true }), { 'a.txt': 'x\n', 'node.bat': '@echo x> planted\r\n' })
  const { app, page } = await launch(dir)
  await answers(app, 0)
  await stageEdit(dir, 'one')
  await commit(page, 'safe')
  await expect.poll(() => git(dir, 'log', '-1', '--format=%s'), { timeout: 15_000 }).toBe('safe')
  expect(existsSync(join(dir, 'planted'))).toBe(false)
  await app.close()
})

test('steps never run in a network folder, where cmd would use C:\\Windows', async () => {
  const dir = flowRepo(steps({ on: 'commit', run: 'node -e "0"', required: true }), { 'a.txt': 'x\n' })
  const share = `\\\\localhost\\${dir[0]}$${dir.slice(2)}`
  test.skip(!existsSync(share), 'needs the administrative share')
  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' })
  const { app, page } = await launch(share)
  await answers(app, 1) // Cancel
  await stageEdit(dir, 'one')
  await commit(page, 'network')
  await expect.poll(async () => (await asked(app))[0]?.message, { timeout: 15_000 }).toContain('network folder')
  expect(git(dir, 'log', '-1', '--format=%s')).toBe('init')
  await app.close()
  for (const name of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) delete process.env[name]
})
