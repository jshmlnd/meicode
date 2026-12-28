import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { type ElectronApplication, expect as baseExpect, type Page, test } from '@playwright/test'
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
  const keys = bar(page).getByRole('region', { name: 'Keys' })
  await keys.getByRole('button', { name: 'Add key' }).click()
  await keys.getByRole('button', { name: /^Provider/ }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Anthropic' }).click()
  await keys.getByLabel('Anthropic key').fill(SECRET)
  await keys.getByRole('button', { name: 'Save' }).click()
  await expect(keys.getByRole('listitem')).toContainText('Anthropic')
  await keys.getByRole('button', { name: 'Add key' }).click()
  await expect(keys.getByLabel(/ key$/)).toHaveValue('')
  expect(await page.content()).not.toContain(SECRET)
  for (const bad of ['sk-ant-x\ny', 'sk ant', 'sk-ü']) {
    const failed = await page.evaluate((key) => window.meicode.ai.setKey('openai', key).then(() => 'saved', String), bad)
    expect(failed).toContain('This is not a key: it has spaces, line breaks or special characters.')
    expect(failed).not.toContain(bad)
  }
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
  const saved = bar(again.page).getByRole('region', { name: 'Keys' }).getByRole('listitem')
  await expect(saved).toContainText('Saved')
  await saved.getByRole('button', { name: 'Delete Anthropic' }).click()
  await again.page.getByRole('button', { name: 'Delete the key' }).click()
  await expect(saved).toHaveCount(0)
  expect(await again.page.evaluate(async () => JSON.stringify(await window.meicode.ai.providers()))).toContain('{"id":"anthropic","ready":false}')
})

test('reads in a row are one line, which opens to all of them', async () => {
  const read = (path: string) => ({ tool: 'read_file', args: { path } })
  const fake = await model({ tool: 'list_files', args: {} }, { tools: [read('a.txt'), read('b.txt')] }, read('gone.txt'), { tool: 'edit_file', args: { path: 'a.txt', find: 'a', replace: 'A' } }, { text: 'I looked.' })
  const { page } = await launch(tempRepo({ 'a.txt': 'a', 'b.txt': 'b' }), fake.profile)
  await pickModel(page)
  const box = bar(page).getByRole('combobox', { name: 'Message' })
  await box.fill('Look around')
  await box.press('Enter')
  await expect(bar(page).getByText('I looked.')).toBeVisible()
  const line = bar(page).getByRole('button', { name: /Explore/ })
  await expect(line).toContainText('3 files, 1 file list')
  await expect(bar(page).getByText('b.txt')).toHaveCount(0)
  await expect(bar(page).getByRole('button', { name: /Edit.*a\.txt/ })).toBeVisible()
  await line.click()
  await expect(bar(page).getByRole('button', { name: /Read.*b\.txt/ })).toBeVisible()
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

const input = (page: Page) => bar(page).getByRole('combobox', { name: 'Message' })
async function say(page: Page, text: string) {
  await input(page).fill(text)
  await input(page).press('Enter')
}
const idle = (page: Page) => expect(bar(page).getByRole('button', { name: 'Send', exact: true })).toBeVisible({ timeout: 15_000 })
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
  // Showing a file takes the focus.
  await expect(page.locator('.view-lines')).toContainText('old')
  await page.waitForTimeout(300)
  await say(page, 'change it')
  await expect(bar(page).locator('strong').getByText('done')).toBeVisible()
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('new\n')
  await expect(page.locator('.view-lines')).toContainText('new')
  await expect(bar(page).getByRole('button', { name: /Write\s*a\.txt/ })).toBeVisible()
  expect(await bar(page).locator('img:not(.agent-by img)').count()).toBe(0)
  await idle(page)
  await expect(bar(page)).toContainText('1,234 tokens')
  expect(fake.requests[0]!.headers['authorization']).toBeUndefined()
  expect(fake.requests[0]!.body.messages[0].content).toContain(repo.replaceAll('\\', '\\'))
})

test('a command asks first, and shows exactly what would run', async () => {
  const repo = tempRepo({ 'a.txt': 'a' })
  const command = `Write-Output "ran" | Set-Content ran.txt # ${'long '.repeat(25)}end`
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
  await prompt.getByRole('button', { name: 'Deny' }).click()
  await expect(bar(page)).toContainText('Sorry.')
  expect(results(fake.requests[1]!)).toEqual(['The user did not allow this command.'])
  expect(readdirSync(repo)).not.toContain('ran.txt')
})

test('a command must be seen to its end before it can be allowed', async () => {
  const repo = tempRepo({ 'a.txt': 'a' })
  const lines = Array.from({ length: 60 }, (_, i) => `# line ${i}`)
  const { page } = await start(repo, { tool: 'run_command', args: { command: ['Write-Output FIRST', ...lines, 'Write-Output LAST'].join('\n') } })
  await say(page, 'go')
  const prompt = bar(page).getByRole('alert')
  const run = prompt.getByRole('button', { name: 'Allow', exact: true })
  await expect(prompt).toContainText('Scroll to the end first.')
  await expect(run).toBeDisabled()
  await expect(prompt.getByRole('button', { name: 'Always allow' })).toBeDisabled()
  await expect(prompt.getByRole('button', { name: 'Deny' })).toBeEnabled()
  // It starts at its first line, inside what can be seen.
  const pre = prompt.locator('pre')
  expect(await pre.evaluate((e) => e.scrollTop)).toBe(0)
  await expect(pre).toBeInViewport({ ratio: 1 })
  await pre.evaluate((e) => e.scrollTo(0, e.scrollHeight))
  await expect(run).toBeEnabled()
  await expect(prompt).not.toContainText('Scroll to the end')
})

test('the page opens no file but its own, whatever an answer draws', async () => {
  const repo = tempRepo({ 'dot.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>' })
  const url = pathToFileURL(join(repo, 'dot.svg')).href
  const { page } = await start(repo, { text: `\`\`\`mermaid\nflowchart LR\n  A@{ img: "${url}", w: 9, h: 9 }\n\`\`\`\n\nThat was it.` })
  const load = (src: string) =>
    page.evaluate((src) => new Promise((r) => { const i = new Image(); i.onload = () => r('loaded'); i.onerror = () => r('refused'); i.src = src }), src)
  expect(await load(url)).toBe('refused')
  expect(await load('file://127.0.0.1/c$/x.png')).toBe('refused')
  await say(page, 'draw')
  await expect(bar(page)).toContainText('That was it.')
  await expect(bar(page)).toContainText('flowchart LR')
  await page.waitForTimeout(1500)
  expect(await page.locator('image, svg[id^=mermaid], [data-streamdown=mermaid]').count()).toBe(0)
})

test('the agent cannot plant a hook', async () => {
  const repo = tempRepo({ 'a.txt': 'a', '.husky/pre-commit': 'npm test\n' })
  execFileSync('git', ['config', 'core.hooksPath', '.husky/_'], { cwd: repo })
  const hook = '#!/bin/sh\necho ran > ran.log\n'
  const { page, fake } = await start(
    repo, { tool: 'write_file', args: { path: '.husky/_/post-index-change', content: hook } }, { text: 'Tried.' }
  )
  await say(page, 'go')
  await expect(bar(page)).toContainText('Tried.')
  expect(results(fake.requests[1]!)[0]).toContain('git runs commands from it')
  expect([existsSync(join(repo, '.husky/_')), existsSync(join(repo, 'ran.log'))]).toEqual([false, false])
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
  await bar(again).getByRole('button', { name: 'Deny' }).click()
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
  const tasks = bar(page).getByRole('region', { name: 'Tasks', exact: true })
  await expect(tasks).toContainText('0 of 2')
  await tasks.getByRole('button').click()
  await expect(tasks.getByRole('listitem')).toHaveText(['Look', 'Build'])
  await bar(page).getByRole('radio', { name: 'Blue' }).click()
  await bar(page).getByRole('button', { name: 'Answer' }).click()
  await expect(tasks).toContainText('1 of 2')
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
  await bar(page).getByRole('button', { name: 'Allow', exact: true }).click()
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
  await bar(page).getByRole('button', { name: 'Skills' }).click()
  const side = page.getByRole('complementary', { name: 'Skills' })
  await side.getByRole('tab', { name: /^Installed/ }).click()
  await side.getByRole('button', { name: /^Ponytail, 1 on/ }).click()
  await side.getByRole('switch', { name: 'ponytail:ponytail', exact: true }).uncheck()
  await side.getByRole('switch', { name: 'mine', exact: true }).check()
  await say(page, 'go')
  await expect(bar(page)).toContainText('Two.')
  expect(system(1)).not.toContain('You are a lazy senior developer.')
  expect(system(1)).toContain('MINE TEXT')
  expect(results(fake.requests[2]!)[0]).toMatch(/^Base folder: .*brainstorming/)
})

test('a file is mentioned with @, and Enter picks it before it sends', async () => {
  const { page, fake } = await start(tempRepo({ 'src/app.ts': 'x', 'src/other.ts': 'y' }), { text: 'Read.' })
  await input(page).pressSequentially('look at @app')
  await expect(page.getByRole('listbox', { name: 'Mentions' }).getByRole('option')).toHaveText(['app.tssrc'])
  await page.keyboard.press('Enter')
  await expect(input(page)).toHaveValue('look at @src/app.ts ')
  expect(fake.requests.length).toBe(0)
  await page.keyboard.press('Enter')
  await expect(bar(page)).toContainText('Read.')
  expect(fake.requests[0]!.body.messages.at(-1).content).toBe('look at @src/app.ts')
})

test('a question is changed or asked again, and what came after it leaves the chat', async () => {
  const { page, fake } = await start(tempRepo({}), { text: 'One.' }, { text: 'Two.' }, { text: 'Three.' }, { text: 'Four.' })
  await say(page, 'first')
  await expect(bar(page)).toContainText('One.')
  await say(page, 'second')
  await expect(bar(page)).toContainText('Two.')
  await idle(page)
  await bar(page).getByRole('button', { name: 'Ask again' }).last().click()
  await expect(bar(page)).toContainText('Three.')
  await expect(bar(page)).not.toContainText('Two.')
  const sent = (n: number) => fake.requests[n]!.body.messages.slice(1).map((m: { content: string }) => m.content)
  expect(sent(2)).toEqual(['first', 'One.', 'second'])
  await idle(page)
  await bar(page).getByRole('button', { name: 'Edit', exact: true }).first().click()
  await bar(page).getByRole('textbox', { name: 'Edit message' }).fill('changed')
  await page.keyboard.press('Enter')
  await expect(bar(page)).toContainText('Four.')
  await expect(bar(page)).not.toContainText('One.')
  expect(sent(3)).toEqual(['changed'])
})

test('a saved prompt is filled in and lands in the box; what the model thinks can be opened', async () => {
  const { page } = await start(tempRepo({}), { thought: 'It adds numbers.', text: 'It is a sum.' })
  await bar(page).getByRole('button', { name: /^Explain/ }).click()
  const form = bar(page).getByRole('form', { name: 'Explain' })
  await form.getByRole('textbox', { name: 'file or folder' }).fill('sum.ts')
  await form.getByRole('button', { name: 'Put in the box' }).click()
  await expect(input(page)).toHaveValue('Explain what sum.ts does and how the rest uses it. Change nothing.')
  await input(page).press('Enter')
  await expect(bar(page)).toContainText('It is a sum.')
  await idle(page)
  const thoughts = bar(page).getByRole('button', { name: /^Thought/ })
  await thoughts.click()
  await expect(bar(page)).toContainText('It adds numbers.')
})

test('checkpoints are listed with what changed since, and one is brought back', async () => {
  const { repo, app, page } = await threeChanges()
  await bar(page).getByRole('button', { name: 'Checkpoints' }).click()
  const list = bar(page).getByRole('region', { name: 'Checkpoints' })
  await expect(list.getByRole('option')).toHaveCount(2)
  await list.getByRole('option').last().click()
  await expect(list).toContainText('3 files are different now.')
  await answerDialogs(app, 0)
  await list.getByRole('button', { name: 'Restore' }).click()
  await expect.poll(() => textOf(repo, 'a.txt')).toBe('old\nline\n')
  await expect(list.getByRole('option')).toHaveCount(3)
})

test('when the AI is done out of sight, the bell says so and leads back', async () => {
  const { page } = await start(tempRepo({}), { text: 'All finished.' })
  await say(page, 'go')
  await bar(page).getByRole('tab', { name: 'TODO' }).click()
  await page.getByRole('button', { name: /^Notifications/ }).click()
  await page.getByText('The AI is done').click()
  await expect(bar(page).getByRole('tab', { name: 'AI' })).toHaveAttribute('aria-selected', 'true')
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

/** Answers the next dialogs, and keeps what they said. */
async function answerDialogs(app: ElectronApplication, response: number) {
  await app.evaluate(({ dialog }, response) => {
    const said: string[] = ((globalThis as { said?: string[] }).said ??= [])
    dialog.showMessageBox = (async (_w: unknown, o: { message: string }) => (said.push(o.message), { response })) as never
  }, response)
  return () => app.evaluate(() => (globalThis as { said?: string[] }).said ?? [])
}
const changed = (page: Page) => bar(page).getByRole('region', { name: 'Changed files' })
const textOf = (repo: string, path: string) => readFileSync(join(repo, path), 'utf8')
async function command(page: Page, name: string) {
  await page.keyboard.press('Control+Shift+P')
  await page.getByRole('combobox').fill(`>${name}`)
  await page.keyboard.press('Enter')
}

const THREE: Turn[] = [
  { tool: 'edit_file', args: { path: 'a.txt', find: 'old', replace: 'new' } },
  { tool: 'write_file', args: { path: 'sub/made.txt', content: 'made' } },
  { tool: 'run_command', args: { command: 'Remove-Item gone.txt' } },
  { text: 'Finished.' }
]
async function threeChanges() {
  const repo = tempRepo({ 'a.txt': 'old\nline\n', 'gone.txt': 'gone' })
  const started = await start(repo, ...THREE)
  await say(started.page, 'go')
  await bar(started.page).getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(bar(started.page)).toContainText('Finished.')
  await expect(changed(started.page)).toContainText('3 files changed')
  return { repo, ...started }
}

test('changed files are reviewed as diffs, and taken back one by one', async () => {
  const { repo, page } = await threeChanges()
  await expect(changed(page).getByRole('listitem')).toContainText(['a.txt', 'gone.txt', 'sub/made.txt'])
  await changed(page).getByRole('button', { name: 'Review a.txt' }).click()
  await expect(page.getByRole('tab', { name: 'a.txt (AI changes)' })).toBeVisible()
  await expect(page.locator('.editor.original')).toContainText('old')
  await expect(page.locator('.editor.modified')).toContainText('new')
  await page.locator('.editor.modified .view-lines').last().click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('mine')
  await changed(page).getByRole('button', { name: 'Revert a.txt' }).click()
  await expect(page.getByText('Save or undo your edits in a.txt first.')).toBeVisible()
  expect(textOf(repo, 'a.txt')).toBe('new\nline\n')
  await page.locator('.editor.modified .view-lines').last().click()
  await page.keyboard.press('Control+s')
  await expect.poll(() => textOf(repo, 'a.txt')).toBe('new\nline\nmine')
  await changed(page).getByRole('button', { name: 'Revert a.txt' }).click()
  await expect(changed(page)).toContainText('2 files changed')
  expect(textOf(repo, 'a.txt')).toBe('old\nline\n')
  expect(textOf(repo, 'sub/made.txt')).toBe('made')
  await changed(page).getByRole('button', { name: 'Revert gone.txt' }).click()
  await expect(changed(page)).toContainText('1 file changed')
  expect(textOf(repo, 'gone.txt')).toBe('gone')
  await changed(page).getByRole('button', { name: 'Revert sub/made.txt' }).click()
  await expect(changed(page)).toHaveCount(0)
  expect(existsSync(join(repo, 'sub/made.txt'))).toBe(false)
})

test('a run is undone in one step, after a question', async () => {
  const { repo, app, page } = await threeChanges()
  let said = await answerDialogs(app, 1)
  await bar(page).getByRole('button', { name: 'Restore' }).click()
  await expect.poll(said).toEqual([
    'Put every file back to how it was before this run?\n\nYour own changes since then are taken back too. Ignored files and git commits stay.'
  ])
  expect(textOf(repo, 'a.txt')).toBe('new\nline\n')
  said = await answerDialogs(app, 0)
  await page.getByRole('treeitem', { name: 'a.txt' }).dblclick()
  await expect(page.locator('.view-lines')).toContainText('new')
  await bar(page).getByRole('button', { name: 'Restore' }).click()
  await expect(changed(page)).toHaveCount(0)
  expect([textOf(repo, 'a.txt'), textOf(repo, 'gone.txt'), existsSync(join(repo, 'sub'))]).toEqual(['old\nline\n', 'gone', false])
  await expect(page.locator('.view-lines')).toContainText('old')
})

test('a restore keeps what was typed but not saved', async () => {
  const { repo, app, page } = await threeChanges()
  await answerDialogs(app, 0)
  await page.getByRole('treeitem', { name: 'a.txt' }).dblclick()
  await page.locator('.view-lines').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('typed')
  await bar(page).getByRole('button', { name: 'Restore' }).click()
  await expect.poll(() => textOf(repo, 'a.txt')).toBe('old\nline\n')
  await expect(page.locator('.view-lines')).toContainText('typed')
  await expect(page.getByText('Your unsaved edits were kept.')).toBeVisible()
})

test('after a reload in the middle of a run, the checkpoint is still there', async () => {
  const repo = tempRepo({ 'a.txt': 'old' })
  const { app, page } = await start(repo, { tool: 'edit_file', args: { path: 'a.txt', find: 'old', replace: 'new' } }, { hang: true })
  await say(page, 'go')
  await expect.poll(() => textOf(repo, 'a.txt')).toBe('new')
  await page.reload()
  await answerDialogs(app, 0)
  await command(page, 'AI: Restore Checkpoint')
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect.poll(() => textOf(repo, 'a.txt')).toBe('old')
  // The restore made one of its own.
  await command(page, 'AI: Restore Checkpoint')
  await expect(page.getByRole('option')).toHaveCount(2)
  await page.keyboard.press('Enter')
  await expect.poll(() => textOf(repo, 'a.txt')).toBe('new')
})

test('nothing is restored under a running agent', async () => {
  const repo = tempRepo({ 'a.txt': 'old' })
  const { page } = await start(repo, { hang: true })
  await say(page, 'go')
  await expect(bar(page)).toContainText('Working…')
  await bar(page).getByRole('button', { name: 'Restore' }).click()
  await expect(page.getByText('Stop the agent first.')).toBeVisible()
})

test('without git, what the agent changed can be taken back', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meicode-plain-'))
  writeFileSync(join(dir, 'a.txt'), 'old')
  const { app, page } = await start(
    dir, { tool: 'edit_file', args: { path: 'a.txt', find: 'old', replace: 'new' } }, { tool: 'write_file', args: { path: 'b.txt', content: 'b' } }
  )
  await say(page, 'go')
  await expect(changed(page)).toContainText('2 files changed')
  await answerDialogs(app, 0)
  await bar(page).getByRole('button', { name: 'Restore' }).click()
  await expect(changed(page)).toHaveCount(0)
  expect([textOf(dir, 'a.txt'), existsSync(join(dir, 'b.txt'))]).toEqual(['old', false])
})

test('an allowed command can be taken off the list', async () => {
  const run: Turn = { tool: 'run_command', args: { command: 'Write-Output hi' } }
  const { page } = await start(tempRepo({ 'a.txt': 'a' }), run, { text: 'One.' }, run, { text: 'Two.' })
  await say(page, 'go')
  await bar(page).getByRole('button', { name: 'Always allow' }).click()
  await expect(bar(page)).toContainText('One.')
  await command(page, 'AI: Forget Allowed Command')
  await expect(page.getByRole('option', { name: 'Write-Output hi' })).toBeVisible()
  await page.keyboard.press('Enter')
  await say(page, 'again')
  await expect(bar(page).getByRole('alert')).toBeVisible()
})

test('how full the context is shows when the model says how much fits', async () => {
  const { page } = await start(tempRepo({}), { text: 'Hello.' })
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('meicode.ai')!)
    saved.state.agent.context = 1600
    localStorage.setItem('meicode.ai', JSON.stringify(saved))
  })
  await page.reload()
  await showAi(page)
  await say(page, 'go')
  await expect(bar(page)).toContainText('Hello.')
  await bar(page).getByRole('button', { name: /^Context: 77% used, 1\.2K of 1\.6K/ }).click()
  await expect(page.getByRole('dialog', { name: 'Context' })).toContainText('Chat, files and tools')
})

test('a file that tools run is changed only after a yes', async () => {
  const repo = tempRepo({ 'package.json': '{"a":1}', 'src/a.ts': 'a' })
  const content = ['{', ...Array.from({ length: 60 }, (_, i) => `"k${i}": 1,`), '"last": 1}'].join('\n')
  const write: Turn = { tool: 'write_file', args: { path: 'package.json', content } }
  const { page, fake } = await start(repo, { tool: 'write_file', args: { path: 'src/a.ts', content: 'b' } }, write, { text: 'Sorry.' }, write, { text: 'Thanks.' })
  await say(page, 'go')
  const prompt = bar(page).getByRole('alert')
  await expect(prompt).toContainText('Change package.json?')
  expect(textOf(repo, 'src/a.ts')).toBe('b')
  // Each line is an element of its own.
  await expect(prompt.locator('pre')).toHaveText(content.replaceAll('\n', ''))
  await expect(prompt.getByRole('button', { name: 'Change', exact: true })).toBeDisabled()
  await expect(prompt.getByRole('button', { name: 'Always allow' })).toHaveCount(0)
  await prompt.getByRole('button', { name: "Don't change" }).click()
  await expect(bar(page)).toContainText('Sorry.')
  expect(results(fake.requests[2]!).at(-1)).toBe('The user did not allow this change.')
  expect(textOf(repo, 'package.json')).toBe('{"a":1}')
  await say(page, 'again')
  await prompt.locator('pre').evaluate((e) => e.scrollTo(0, e.scrollHeight))
  await prompt.getByRole('button', { name: 'Change', exact: true }).click()
  await expect(bar(page)).toContainText('Thanks.')
  expect(textOf(repo, 'package.json').replaceAll('\r\n', '\n')).toBe(content)
})
