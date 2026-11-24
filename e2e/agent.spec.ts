import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as baseExpect, type Page, test } from '@playwright/test'
import { fakeModel, type Turn } from './fakeModel'
import { launch, tempRepo } from './fixtures'

// Checkpoints start many programs, which is slow on a busy computer.
test.setTimeout(120_000)
const expect = baseExpect.configure({ timeout: 20_000 })

const closers: (() => void)[] = []
test.afterEach(() => closers.splice(0).forEach((close) => close()))

async function model(...turns: Turn[]) {
  const fake = await fakeModel(...turns)
  closers.push(fake.close)
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ 'ai.ollama.url': fake.url }))
  return { ...fake, profile }
}

const bar = (page: Page) => page.getByRole('complementary', { name: 'AI, Notes and TODO' })
const showAi = (page: Page) => bar(page).getByRole('tab', { name: 'AI' }).click()

async function pickModel(page: Page, name = 'fake-1') {
  await showAi(page)
  await bar(page).getByRole('button', { name: 'Agent model' }).click()
  await page.getByRole('option', { name }).click()
}

test('the interface around the panel did not change', async () => {
  const { page } = await launch(tempRepo({ 'a.txt': 'a' }))
  await bar(page).getByRole('tab', { name: 'Notes' }).click()
  const look = (selector: string) =>
    page.locator(selector).first().evaluate((e) => {
      const s = getComputedStyle(e)
      return [s.backgroundColor, s.color, s.padding, s.margin, s.fontSize, s.borderWidth, s.borderRadius, s.boxSizing, s.lineHeight]
    })
  for (const [selector, expected] of Object.entries(LOOKS)) expect([selector, ...(await look(selector))]).toEqual([selector, ...expected])
})

// As it was before Tailwind came in.
const LOOKS: Record<string, string[]> = {
  '.side-bar h2': ['rgba(0, 0, 0, 0)', 'rgb(157, 157, 157)', '8px 12px', '0px', '11px', '0px', '0px', 'border-box', '16.5px'],
  '.activity-bar button': ['rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)', '2px 6px', '0px', '13px', '0px 0px 0px 2px', '0px', 'border-box', '19.5px'],
  '.right-bar input': ['rgb(45, 45, 48)', 'rgb(204, 204, 204)', '3px 6px', '0px', '13px', '1px', '4px', 'border-box', '19.5px'],
  '.panel-tabs button': ['rgba(0, 0, 0, 0)', 'rgb(157, 157, 157)', '2px 6px', '0px', '12px', '0px', '4px', 'border-box', '18px'],
  '.status-bar': ['rgb(255, 41, 144)', 'rgb(30, 28, 30)', '0px 8px', '0px', '12px', '0px', '0px', 'border-box', '18px'],
  '[role=treeitem]': ['rgba(0, 0, 0, 0)', 'rgb(204, 204, 204)', '0px', '0px', '13px', '0px', '0px', 'border-box', '19.5px'],
  '.status-bar button': ['rgba(0, 0, 0, 0)', 'rgb(30, 28, 30)', '2px 6px', '0px', '12px', '0px', '4px', 'border-box', '18px']
}

test('a model is picked from the live list, and remembered', async () => {
  const fake = await model()
  const { page } = await launch(tempRepo({}), fake.profile)
  await showAi(page)
  await expect(bar(page).getByRole('button', { name: 'Agent model' })).toHaveText('Pick a model')
  await bar(page).getByRole('button', { name: 'Agent model' }).click()
  await expect(page.getByRole('option')).toHaveText(['fake-1', 'fake-2'])
  await expect(page.getByRole('dialog')).toContainText('Ollama')
  await page.getByRole('option', { name: 'fake-2' }).click()
  await expect(bar(page).getByRole('button', { name: 'Agent model' })).toHaveText('fake-2')
  await page.reload()
  await showAi(page)
  await expect(bar(page).getByRole('button', { name: 'Agent model' })).toHaveText('fake-2')
})

test('a provider that cannot be reached says so', async () => {
  const fake = await model()
  fake.close()
  const { page } = await launch(tempRepo({}), fake.profile)
  await showAi(page)
  await bar(page).getByRole('button', { name: 'Agent model' }).click()
  await expect(page.getByRole('dialog')).toContainText('Could not reach Ollama.')
})

test('a key is saved encrypted, and nothing shows or returns it', async () => {
  const SECRET = 'sk-ant-THIS-IS-THE-SECRET'
  const fake = await model()
  const repo = tempRepo({ 'a.txt': 'a' })
  const { app, page } = await launch(repo, fake.profile)
  await showAi(page)
  await bar(page).getByRole('button', { name: 'AI settings' }).click()
  const row = bar(page).getByRole('group', { name: 'Anthropic' })
  await row.getByLabel('Anthropic key').fill(SECRET)
  await row.getByRole('button', { name: 'Save' }).click()
  await expect(row).toContainText('Saved')
  await expect(row.getByLabel('Anthropic key')).toHaveValue('')
  expect(await page.content()).not.toContain(SECRET)
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(SECRET)
  expect(await page.evaluate(async () => JSON.stringify(await window.meicode.ai.providers()))).toContain('{"id":"anthropic","ready":true}')
  await app.close()
  for (const dir of [fake.profile, repo]) {
    for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
      if (e.isFile() && !/lockfile|LOCK/.test(e.name)) expect([e.name, readFileSync(join(e.parentPath, e.name)).includes(SECRET)]).toEqual([e.name, false])
    }
  }
  const again = await launch(repo, fake.profile)
  await showAi(again.page)
  await bar(again.page).getByRole('button', { name: 'AI settings' }).click()
  await expect(bar(again.page).getByRole('group', { name: 'Anthropic' })).toContainText('Saved')
  await bar(again.page).getByRole('group', { name: 'Anthropic' }).getByRole('button', { name: 'Remove' }).click()
  await expect(bar(again.page).getByRole('group', { name: 'Anthropic' })).not.toContainText('Saved')
})

test('a request stays with its provider', async () => {
  const other = await model()
  const fake = await model({ redirect: `${other.url}/v1/stolen` })
  const { page } = await launch(tempRepo({}), fake.profile)
  const ask = (url: string) =>
    page.evaluate(
      (url) => window.meicode.ai.fetch({ id: 'x', provider: 'ollama', url, method: 'POST', headers: {}, body: '{}' }).then(() => 'sent', String),
      url
    )
  expect(await ask(`${other.url}/v1/chat`)).toContain('Not an address of this provider.')
  expect(await ask('https://api.anthropic.com/v1/messages')).toContain('Not an address of this provider.')
  expect(await ask(`${fake.url}/v1/chat`)).toContain('Could not reach Ollama.')
  expect(fake.requests.length).toBe(1)
  expect(other.requests).toEqual([])
})

const input = (page: Page) => bar(page).getByRole('textbox', { name: 'Message' })
async function say(page: Page, text: string) {
  await input(page).fill(text)
  await page.keyboard.press('Enter')
}
const idle = (page: Page) => expect(bar(page).getByRole('button', { name: 'Submit' })).toBeVisible({ timeout: 15_000 })
async function start(repo: string, ...turns: Turn[]) {
  const fake = await model(...turns)
  const { app, page } = await launch(repo, fake.profile)
  await pickModel(page)
  return { fake, app, page }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const results = (request: { body: any }) => request.body.messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content as string)

test('the agent writes a file, and answers in Markdown without loading pictures', async () => {
  const repo = tempRepo({ 'a.txt': 'old\n' })
  const { page, fake } = await start(
    repo,
    { tool: 'write_file', args: { path: 'a.txt', content: 'new\n' } },
    { text: 'All **done**. ![x](https://evil.test/x.png) ![y](//server/y.png) ![z](a.png)' }
  )
  await page.getByRole('treeitem', { name: 'a.txt' }).dblclick()
  await say(page, 'change it')
  await expect(bar(page).locator('[data-streamdown=strong], strong').getByText('done')).toBeVisible()
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('new\n')
  await expect(page.locator('.view-lines')).toContainText('new')
  await expect(bar(page).getByRole('button', { name: 'Write a.txt' })).toBeVisible()
  expect(await bar(page).locator('img').count()).toBe(0)
  await idle(page)
  await expect(bar(page)).toContainText('1,234 tokens')
  expect(fake.requests[0]!.headers['authorization']).toBeUndefined()
  expect(fake.requests[0]!.body.messages[0].content).toContain(repo.replaceAll('\\', '\\'))
})

test('a command asks first, and shows exactly what would run', async () => {
  const repo = tempRepo({ 'a.txt': 'a' })
  const command = `Write-Output "ran" | Set-Content ran.txt # ${'long '.repeat(60)}end`
  const { page, fake } = await start(repo, { tool: 'run_command', args: { command } }, { text: 'Sorry.' })
  await say(page, 'go')
  const prompt = bar(page).getByRole('alert')
  await expect(prompt.locator('pre')).toHaveText(command)
  const box = (await prompt.locator('pre').evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]))
  expect(box).toEqual([0, 0])
  // A stray Enter approves nothing.
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)
  expect(readdirSync(repo)).not.toContain('ran.txt')
  await prompt.getByRole('button', { name: "Don't run" }).click()
  await expect(bar(page)).toContainText('Sorry.')
  expect(results(fake.requests[1]!)).toEqual(['The user did not allow this command.'])
  expect(readdirSync(repo)).not.toContain('ran.txt')
})

test('"Always allow" is remembered for that exact command in that repo', async () => {
  const repo = tempRepo({ 'a.txt': 'a' })
  const run = (command: string): Turn => ({ tool: 'run_command', args: { command } })
  const { app, page, fake } = await start(repo, run('Add-Content log.txt one'), { text: 'First.' }, run('Add-Content log.txt one'), { text: 'Second.' })
  await say(page, 'go')
  await bar(page).getByRole('button', { name: 'Always allow' }).click()
  await expect(bar(page)).toContainText('First.')
  await say(page, 'again')
  await expect(bar(page)).toContainText('Second.')
  expect(results(fake.requests[1]!)[0]).toContain('Exit code 0')
  expect(readFileSync(join(repo, 'log.txt'), 'utf8').trim().split(/\s+/)).toEqual(['one', 'one'])
  await app.close()

  fake.turns.push(run('Add-Content log.txt one'), { text: 'Third.' }, run('Add-Content log.txt one '), { text: 'Fourth.' })
  const again = (await launch(repo, fake.profile)).page
  await showAi(again)
  await say(again, 'go')
  await expect(bar(again)).toContainText('Third.')
  await say(again, 'go')
  await expect(bar(again).getByRole('alert')).toBeVisible({ timeout: 15_000 })
  await bar(again).getByRole('button', { name: "Don't run" }).click()
  await expect(bar(again)).toContainText('Fourth.')
})

test('a question is asked in the panel, and tasks are shown', async () => {
  const items = (a: string, b: string) => ({ items: [{ text: 'Look', status: a }, { text: 'Build', status: b }] })
  const { page, fake } = await start(
    tempRepo({}),
    { tool: 'todo', args: items('in_progress', 'pending') },
    { tool: 'ask_user', args: { question: 'Which color?', options: ['Red', 'Blue'] } },
    { tool: 'todo', args: items('done', 'in_progress') },
    { hang: true }
  )
  await say(page, 'go')
  const tasks = bar(page).getByRole('region', { name: 'Tasks' })
  await expect(tasks.getByRole('listitem')).toHaveText(['Look', 'Build'])
  await expect(tasks).toContainText('2 tasks left')
  await bar(page).getByRole('radio', { name: 'Blue' }).click()
  await bar(page).getByRole('button', { name: 'Answer' }).click()
  await expect(tasks).toContainText('1 task left')
  expect(results(fake.requests[2]!).at(-1)).toBe('Blue')
  await bar(page).getByRole('button', { name: 'Stop' }).click()
  await idle(page)
})

test('files can be attached', async () => {
  const { page, fake } = await start(tempRepo({}), { text: 'Seen.' })
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  await bar(page).locator('input[type=file]').setInputFiles([
    { name: 'dot.png', mimeType: 'image/png', buffer: png },
    { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('hello ü') }
  ])
  await expect(bar(page)).toContainText('dot.png')
  await say(page, 'look')
  await expect(bar(page)).toContainText('Seen.')
  const { content } = fake.requests[0]!.body.messages.at(-1)
  expect(content).toContainEqual({ type: 'text', text: '<file name="note.txt">\nhello ü\n</file>' })
  expect(JSON.stringify(content)).toContain(`data:image/png;base64,${png.toString('base64')}`)
  await expect(input(page)).toHaveValue('')

  await bar(page).locator('input[type=file]').setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from([80, 0, 255]) })
  await say(page, 'and this')
  await expect(page.getByText('x.zip could not be attached')).toBeVisible()
  await expect(input(page)).toHaveValue('and this')
})

test('Stop ends a request and a command, and the next message works', async () => {
  const repo = tempRepo({ 'a.txt': 'a' })
  const { page, fake } = await start(
    repo, { hang: true }, { tool: 'run_command', args: { command: 'Set-Content pid.txt $PID; Start-Sleep 60' } }
  )
  await say(page, 'one')
  await expect.poll(() => fake.requests.length).toBe(1)
  await bar(page).getByRole('button', { name: 'Stop' }).click()
  await idle(page)
  await say(page, 'two')
  await bar(page).getByRole('button', { name: 'Run', exact: true }).click()
  await expect.poll(() => readdirSync(repo)).toContain('pid.txt')
  await expect.poll(() => readFileSync(join(repo, 'pid.txt'), 'utf8').trim()).not.toBe('')
  await bar(page).getByRole('button', { name: 'Stop' }).click()
  await idle(page)
  const pid = Number(readFileSync(join(repo, 'pid.txt'), 'utf8'))
  await expect.poll(() => { try { return process.kill(pid, 0) } catch { return false } }).toBe(false)
  await say(page, 'three')
  await expect(bar(page)).toContainText('Done.')
})

test('what the provider says went wrong is shown', async () => {
  const { page } = await start(tempRepo({}), { status: 401, message: 'You must sign in to this model' }, { text: 'Better.' })
  await say(page, 'go')
  await expect(bar(page)).toContainText('You must sign in to this model (401)')
  await say(page, 'again')
  await expect(bar(page)).toContainText('Better.')
  await expect(bar(page)).not.toContainText('You must sign in')
})

test('skills: always on, off, and loaded when needed', async () => {
  const repo = tempRepo({ '.meicode/skills/mine/SKILL.md': '---\nname: mine\ndescription: My own skill.\n---\nMINE TEXT' })
  const { page, fake } = await start(repo, { text: 'One.' }, { tool: 'load_skill', args: { name: 'superpowers:brainstorming' } }, { text: 'Two.' })
  await say(page, 'go')
  await expect(bar(page)).toContainText('One.')
  const system = (n: number) => fake.requests[n]!.body.messages[0].content as string
  expect(system(0)).toContain('You are a lazy senior developer.')
  expect(system(0)).toContain('- mine: My own skill.')
  expect(system(0)).not.toContain('MINE TEXT')
  await bar(page).getByRole('button', { name: 'AI settings' }).click()
  await bar(page).getByRole('checkbox', { name: 'ponytail:ponytail', exact: true }).uncheck()
  await bar(page).getByRole('checkbox', { name: 'mine', exact: true }).check()
  await bar(page).getByRole('button', { name: 'AI settings' }).click()
  await say(page, 'go')
  await expect(bar(page)).toContainText('Two.')
  expect(system(1)).not.toContain('You are a lazy senior developer.')
  expect(system(1)).toContain('MINE TEXT')
  expect(results(fake.requests[2]!)[0]).toMatch(/^Base folder: .*brainstorming/)
})

test('a new chat starts over', async () => {
  const { page, fake } = await start(tempRepo({}), { text: 'One.' }, { text: 'Two.' })
  await say(page, 'first message')
  await expect(bar(page)).toContainText('One.')
  await bar(page).getByRole('button', { name: 'New chat' }).click()
  await expect(bar(page)).not.toContainText('One.')
  await say(page, 'second message')
  await expect(bar(page)).toContainText('Two.')
  expect(JSON.stringify(fake.requests[1]!.body)).not.toContain('first message')
})
