import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, expect as baseExpect, type Page, test } from '@playwright/test'
import { fakeGitHub, TOKEN } from './fakeGitHub'
import { launch, tempRepo } from './fixtures'

test.setTimeout(90_000)
const expect = baseExpect.configure({ timeout: 15_000 })

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim()
function profileDir(settings: object = { 'github.clientId': 'client-1' }): string {
  const dir = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings))
  return dir
}
/** A repo whose origin is o/r on GitHub, but is pushed to a folder. */
function repoOnGitHub(files: Record<string, string> = { 'a.txt': 'one\n' }) {
  const repo = tempRepo(files)
  const bare = mkdtempSync(join(tmpdir(), 'meicode-bare-'))
  git(bare, 'init', '-q', '--bare', '-b', 'main')
  git(repo, 'config', `url.${bare.replaceAll('\\', '/')}.insteadOf`, 'https://github.com/o/r.git')
  git(repo, 'remote', 'add', 'origin', 'https://github.com/o/r.git')
  git(repo, 'push', '-q', '-u', 'origin', 'main')
  return { repo, bare }
}
const view = (page: Page) => page.getByRole('complementary', { name: 'GitHub' })
async function show(page: Page) {
  await page.getByRole('button', { name: 'GitHub', exact: true }).click()
  await expect(view(page)).toBeVisible()
}
async function watchLinks(app: ElectronApplication) {
  await app.evaluate(({ shell }) => {
    const opened: string[] = ((globalThis as { opened?: string[] }).opened = [])
    shell.openExternal = (async (url: string) => void opened.push(url)) as never
  })
  return () => app.evaluate(() => (globalThis as { opened?: string[] }).opened!)
}
async function signIn(page: Page, hub: Awaited<ReturnType<typeof fakeGitHub>>) {
  hub.state.signIn = 'approve'
  await page.evaluate(() => window.meicode.github.signIn())
  await expect.poll(() => page.evaluate(() => window.meicode.github.state().then((s) => s.signedIn))).toBe(true)
}

test('sign in by code, in every window, kept after a restart, and out again', async () => {
  const hub = await fakeGitHub()
  const profile = profileDir()
  const { repo } = repoOnGitHub()
  let { app, page } = await launch(repo, profile, hub.env)
  const links = await watchLinks(app)
  await page.waitForTimeout(500)
  expect(hub.requests).toEqual([])
  await show(page)
  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.meicode.workspace.newWindow())
  const second = await opened
  await show(second)

  await view(page).getByRole('button', { name: 'Sign In' }).click()
  await expect(view(page)).toContainText('ABCD-1234')
  await view(page).getByRole('button', { name: 'Copy Code and Open GitHub' }).click()
  expect(await links()).toEqual([`${hub.url}/login/device`])
  hub.state.signIn = 'approve'
  for (const p of [page, second]) await expect(view(p).getByRole('button', { name: 'Sign Out' })).toBeVisible()
  await expect(view(page)).toContainText('octo')
  await expect(view(second)).toContainText('The remote origin is not on github.com.')
  expect(hub.requests.filter((r) => r.auth).every((r) => r.auth === `Bearer ${TOKEN}`)).toBe(true)
  await app.close()

  for (const file of ['meicode.db', 'settings.json', 'state.json']) expect(readFileSync(join(profile, file)).includes(TOKEN), file).toBe(false)
  ;({ app, page } = await launch(repo, profile, hub.env))
  await show(page)
  await expect(view(page)).toContainText('octo')
  // The page cannot use the token for anything else.
  const refused = await page.evaluate(async (url) => {
    const ask = (run: () => Promise<unknown>) => run().then(() => 'done', (e: Error) => e.message)
    return [
      await ask(() => window.meicode.ai.setKey('github' as never, 'x')),
      await ask(() => window.meicode.ai.fetch({ id: '1', provider: 'github' as never, url, method: 'GET', headers: {} }))
    ]
  }, `${hub.url}/user`)
  for (const message of refused) expect(message).toContain('Unknown provider.')
  await view(page).getByRole('button', { name: 'Sign Out' }).click()
  await expect(view(page).getByRole('button', { name: 'Sign In' })).toBeVisible()
  await app.close()
  hub.close()
})

test('a sign-in that does not work says why, and can be tried again', async () => {
  const hub = await fakeGitHub()
  const profile = profileDir({})
  const { app, page } = await launch(repoOnGitHub().repo, profile, hub.env)
  await show(page)
  await expect(view(page)).toContainText('github.clientId')
  await expect(view(page).getByRole('button', { name: 'Sign In' })).toHaveCount(0)
  await page.evaluate(() => window.meicode.settings.set('github.clientId', 'wrong'))
  const button = view(page).getByRole('button', { name: 'Sign In' })
  await button.click()
  await expect(view(page)).toContainText('GitHub does not know this Client ID.')
  await page.evaluate(() => window.meicode.settings.set('github.clientId', 'client-1'))
  for (const [answer, says] of [['access_denied', 'Sign-in was cancelled on GitHub.'], ['expired_token', 'The code expired. Sign in again.']] as const) {
    hub.state.signIn = answer
    await button.click()
    await expect(view(page)).toContainText(says)
  }
  hub.state.signIn = 'pending'
  await button.click()
  await expect(view(page)).toContainText('ABCD-1234')
  await view(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(button).toBeVisible()
  hub.state.signIn = 'approve'
  await page.waitForTimeout(800)
  expect(await page.evaluate(() => window.meicode.github.state().then((s) => s.signedIn))).toBe(false)
  hub.close()
  await button.click()
  await expect(view(page)).toContainText('Could not reach GitHub.')
  await app.close()
})

test('pull requests, issues and runs, and what happens when GitHub does not answer', async () => {
  const hub = await fakeGitHub({
    pulls: [
      { number: 1, title: 'First', head: 'other', base: 'main' }, { number: 2, title: 'Mine', head: 'feat', base: 'main', draft: true },
      { number: 9, title: 'Elsewhere', head: 'x', base: 'main', url: 'https://evil.test/x' }
    ],
    issues: [{ number: 3, title: 'A <b>bug</b>' }],
    runs: [
      { name: 'CI', title: 'Fix', branch: 'feat', status: 'completed', conclusion: 'success' }, { name: 'CI', title: 'Broke', branch: 'feat', status: 'completed', conclusion: 'failure' },
      { name: 'Deploy', title: 'Now', branch: 'main', status: 'in_progress', conclusion: null }
    ]
  })
  const { repo } = repoOnGitHub()
  git(repo, 'switch', '-q', '-c', 'feat')
  const { app, page } = await launch(repo, profileDir(), hub.env)
  const links = await watchLinks(app)
  await signIn(page, hub)
  await show(page)
  const list = (name: string) => view(page).getByRole('region', { name })
  await expect(list('Pull Requests').getByRole('button')).toHaveText([/Mine.*Draft/, /First/])
  await expect(list('Issues')).toContainText('A <b>bug</b>')
  await expect(list('Actions').getByRole('button')).toHaveText([/Fix/, /Broke/, /Now/])
  await expect(list('Actions').getByRole('button', { name: /Passed/ })).toHaveCount(1)
  await expect(list('Actions').getByRole('button', { name: /Failed/ })).toHaveCount(1)
  await expect(list('Actions').getByRole('button', { name: /Running/ })).toHaveCount(1)
  await list('Pull Requests').getByRole('button', { name: /First/ }).click()
  await list('Issues').getByRole('button').click()
  await list('Actions').getByRole('button', { name: /Broke/ }).click()
  expect(await links()).toEqual(['/o/r/pull/1', '/o/r/issues/3', '/o/r/actions/runs/1'].map((p) => hub.url + p))

  hub.state.issues.push({ number: 4, title: 'New one' })
  await view(page).getByRole('button', { name: 'Refresh' }).click()
  await expect(list('Issues')).toContainText('New one')
  hub.answers['/repos/o/r/issues'] = (res) => res.writeHead(500).end()
  await view(page).getByRole('button', { name: 'Refresh' }).click()
  await expect(view(page).getByRole('alert')).toContainText('GitHub answered with error 500.')
  await expect(list('Pull Requests')).toContainText('First')
  hub.answers['/repos/o/r/issues'] = (res) => res.writeHead(301, { location: `${hub.url}/elsewhere` }).end()
  await view(page).getByRole('button', { name: 'Refresh' }).click()
  await expect(view(page).getByRole('alert')).toContainText('renamed or moved')
  expect(hub.paths().some((p) => p.includes('/elsewhere'))).toBe(false)
  hub.answers['/repos/o/r/issues'] = (res) => res.writeHead(401).end('{}')
  await view(page).getByRole('button', { name: 'Refresh' }).click()
  await expect(view(page).getByRole('button', { name: 'Sign In' })).toBeVisible()
  await expect(view(page)).toContainText('GitHub signed you out. Sign in again.')
  expect(await page.evaluate(() => window.meicode.github.state().then((s) => s.signedIn))).toBe(false)
  await app.close()
  hub.close()
})

test('without a folder, a repo or GitHub it says so', async () => {
  const hub = await fakeGitHub()
  const profile = profileDir()
  const folder = mkdtempSync(join(tmpdir(), 'meicode-plain-'))
  const elsewhere = tempRepo({ 'a.txt': 'x' })
  git(elsewhere, 'remote', 'add', 'origin', 'https://gitlab.com/o/r.git')
  for (const where of [undefined, folder, elsewhere]) {
    const { app, page } = await launch(where, profile, hub.env)
    await signIn(page, hub)
    await show(page)
    await expect(view(page)).toContainText('The remote origin is not on github.com.')
    await app.close()
  }
  expect(hub.paths().filter((p) => p.includes('/repos/o/r'))).toEqual([])
  hub.close()
})

/** What the main process asked, and the answers it gets. */
async function answers(app: ElectronApplication, ...list: number[]) {
  await app.evaluate(({ dialog }, list) => {
    const asked: { message: string; buttons: string[] }[] = ((globalThis as { asked?: object[] }).asked = []) as never
    dialog.showMessageBox = (async (_w: unknown, o: { message: string; buttons: string[]; cancelId: number }) => {
      asked.push({ message: o.message, buttons: o.buttons })
      return { response: list.shift() ?? o.cancelId }
    }) as never
  }, list)
  return () => app.evaluate(() => (globalThis as { asked?: { message: string; buttons: string[] }[] }).asked!)
}
const commit = (repo: string, file: string, message: string) => {
  writeFileSync(join(repo, file), message)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', message)
}
const remote = (bare: string, ref: string) => {
  try {
    return git(bare, 'rev-parse', '--verify', '-q', ref)
  } catch {
    return ''
  }
}
const FLOW = (steps: object[] = []) => ({
  branches: [{ name: 'main', protected: true }, { name: 'feature/*', protected: false }],
  edges: [{ from: 'feature/*', to: 'main' }], steps
})

test('create a pull request of a branch that is not pushed yet, and find it again', async () => {
  const hub = await fakeGitHub()
  const { repo, bare } = repoOnGitHub()
  git(repo, 'switch', '-q', '-c', 'feat')
  commit(repo, 'b.txt', 'Add b')
  const { app, page } = await launch(repo, profileDir(), hub.env)
  const links = await watchLinks(app)
  await signIn(page, hub)
  await show(page)
  await view(page).getByRole('button', { name: 'Create Pull Request…' }).click()
  const title = view(page).getByRole('textbox', { name: 'Title' })
  await expect(title).toHaveValue('Add b')
  await expect(view(page).getByRole('combobox', { name: 'Into' })).toHaveValue('main')
  await title.fill('Add the file b')
  await view(page).getByRole('textbox', { name: 'Text' }).fill('Because.\n\nReally "so".')
  await view(page).getByRole('checkbox', { name: 'Draft' }).check()
  await view(page).getByRole('button', { name: 'Create', exact: true }).click()
  await expect.poll(links).toEqual([`${hub.url}/o/r/pull/100`])
  expect(remote(bare, 'feat')).toBe(git(repo, 'rev-parse', 'HEAD'))
  const made = hub.requests.filter((r) => r.method === 'POST' && r.path === '/repos/o/r/pulls')
  expect(made.map((r) => r.body)).toEqual([{ title: 'Add the file b', body: 'Because.\n\nReally "so".', base: 'main', draft: true, head: 'o:feat' }])
  await expect(view(page).getByRole('region', { name: 'Pull Requests' })).toContainText('Add the file b')

  commit(repo, 'c.txt', 'Add c')
  await view(page).getByRole('button', { name: 'Create Pull Request…' }).click()
  await view(page).getByRole('button', { name: 'Create', exact: true }).click()
  await expect.poll(links).toHaveLength(2)
  expect((await links())[1]).toBe(`${hub.url}/o/r/pull/100`)
  expect(remote(bare, 'feat')).toBe(git(repo, 'rev-parse', 'HEAD'))
  expect(hub.requests.filter((r) => r.method === 'POST' && r.path === '/repos/o/r/pulls')).toHaveLength(1)
  await app.close()
  hub.close()
})

test('a pull request that cannot be created says why and leaves nothing half done', async () => {
  const hub = await fakeGitHub()
  const { repo, bare } = repoOnGitHub()
  git(repo, 'switch', '-q', '-c', 'feat')
  const { app, page } = await launch(repo, profileDir(), hub.env)
  await signIn(page, hub)
  await show(page)
  await page.evaluate(() => window.meicode.git.status())
  const create = (p: object) => page.evaluate((p) => window.meicode.github.createPull({ title: 'T', body: '', base: 'main', draft: false, ...p }), p)
  const says = async (p: object, output: RegExp) => {
    expect(await create(p)).toMatchObject({ ok: false, output: expect.stringMatching(output) })
    expect(hub.state.pulls).toEqual([])
  }
  await says({}, /feat has nothing that is not on main/)
  expect(remote(bare, 'feat')).toBe('')
  commit(repo, 'b.txt', 'Add b')
  await says({ title: '  ' }, /needs a title/)
  await says({ base: 'feat' }, /You are on feat/)
  expect(remote(bare, 'feat')).toBe('')
  writeFileSync(join(bare, 'hooks', 'pre-receive'), '#!/bin/sh\necho "not today" >&2\nexit 1\n')
  await says({}, /not today/)
  writeFileSync(join(bare, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 0\n')
  await says({ base: 'nowhere' }, /feat was pushed, but no pull request was opened. Validation Failed: base is invalid/)
  hub.answers['/repos/o/r/pulls'] = (res) => res.writeHead(503).end()
  await expect(create({}).catch((e: Error) => e.message)).resolves.toContain('GitHub answered with error 503.')
  delete hub.answers['/repos/o/r/pulls']
  git(repo, 'switch', '-q', '--detach')
  await says({}, /You are not on a branch/)
  await app.close()
  hub.close()
})

test('Finish opens a pull request, after the steps', async () => {
  const hub = await fakeGitHub()
  const steps = [{ on: 'merge', into: 'main', run: 'echo merged>merge.log', required: true }, { on: 'push', run: 'echo pushed>push.log', required: true }]
  const { repo, bare } = repoOnGitHub({ '.meicode/workflow.json': JSON.stringify(FLOW(steps)), '.gitignore': '*.log\n' })
  git(repo, 'switch', '-q', '-c', 'feature/x')
  commit(repo, 'b.txt', 'One')
  commit(repo, 'c.txt', 'Two')
  const { app, page } = await launch(repo, profileDir(), hub.env)
  const links = await watchLinks(app)
  await signIn(page, hub)
  const asked = await answers(app, 0, 0, 0)
  const finish = () => page.evaluate(() => window.meicode.workflow.finish('main'))
  expect(await finish()).toMatchObject({ ok: true, url: `${hub.url}/o/r/pull/100` })
  expect((await asked())[0]).toEqual({ message: 'Finish feature/x into main?', buttons: ['Open Pull Request', 'Merge Here', 'Cancel'] })
  expect(readFileSync(join(repo, 'merge.log'), 'utf8') + readFileSync(join(repo, 'push.log'), 'utf8')).toContain('merged')
  expect(hub.requests.find((r) => r.method === 'POST' && r.path === '/repos/o/r/pulls')!.body).toEqual({ title: 'feature/x', body: '- Two\n- One', base: 'main', draft: false, head: 'o:feature/x' })
  expect(remote(bare, 'feature/x')).toBe(git(repo, 'rev-parse', 'HEAD'))
  expect(git(repo, 'branch', '--show-current')).toBe('feature/x')

  await answers(app, 2)
  expect(await finish()).toMatchObject({ ok: false, code: 'cancelled' })
  writeFileSync(join(repo, 'b.txt'), 'unsaved work')
  expect(await finish()).toMatchObject({ ok: false, output: 'Commit or stash your changes first.' })
  git(repo, 'checkout', '-q', '.')
  await answers(app, 1)
  expect(await finish()).toMatchObject({ ok: true })
  expect(git(repo, 'branch', '--show-current')).toBe('main')
  expect(git(repo, 'log', '-1', '--format=%s')).toBe("Merge branch 'feature/x' into main")
  expect(await links()).toEqual([])
  await app.close()
  hub.close()
})

test('Finish stops before the push when a step fails or the branch changes, and merges without GitHub', async () => {
  const hub = await fakeGitHub()
  const { repo, bare } = repoOnGitHub({ '.meicode/workflow.json': JSON.stringify(FLOW([{ on: 'merge', into: 'main', run: 'exit 3', required: true }])) })
  git(repo, 'switch', '-q', '-c', 'feature/x')
  commit(repo, 'b.txt', 'One')
  const { app, page } = await launch(repo, profileDir(), hub.env)
  await signIn(page, hub)
  const finish = () => page.evaluate(() => window.meicode.workflow.finish('main'))
  await answers(app, 0, 0)
  expect(await finish()).toMatchObject({ ok: false, output: expect.stringContaining('Required step failed: exit 3') })
  expect(remote(bare, 'feature/x')).toBe('')

  commit(repo, '.meicode/workflow.json', JSON.stringify(FLOW([{ on: 'merge', into: 'main', run: 'git switch -q main', required: true }])))
  await answers(app, 0, 0)
  expect(await finish()).toMatchObject({ ok: false, output: expect.stringContaining('You switched to main meanwhile') })
  expect(remote(bare, 'feature/x')).toBe('')
  git(repo, 'switch', '-q', 'feature/x')
  commit(repo, '.meicode/workflow.json', JSON.stringify(FLOW()))

  hub.answers['/repos/o/r/pulls'] = (res) => (hub.requests.at(-1)!.method === 'POST' ? res.writeHead(503).end() : res.end('[]'))
  await answers(app, 0)
  expect(await finish()).toMatchObject({ ok: false, output: 'feature/x was pushed, but no pull request was opened. GitHub answered with error 503.' })
  expect(remote(bare, 'feature/x')).toBe(git(repo, 'rev-parse', 'HEAD'))

  await page.evaluate(() => window.meicode.github.signOut())
  const asked = await answers(app, 0)
  expect(await finish()).toMatchObject({ ok: true })
  expect((await asked())[0]!.buttons).toEqual(['Merge', 'Cancel'])
  await app.close()
  hub.close()
})

test('clone from the list and by typing, and open it here or in a new window', async () => {
  const hub = await fakeGitHub({ repos: [{ full_name: 'o/r', private: true, description: 'Mine' }] })
  const { bare } = repoOnGitHub({ 'hello.txt': 'hi\n' })
  const config = join(mkdtempSync(join(tmpdir(), 'meicode-config-')), 'gitconfig')
  writeFileSync(config, `[url "${bare.replaceAll('\\', '/')}"]\n\tinsteadOf = https://github.com/o/r.git\n\tinsteadOf = https://example.test/x/other.git\n`)
  const { app, page } = await launch(undefined, profileDir(), { ...hub.env, GIT_CONFIG_GLOBAL: config })
  await signIn(page, hub)
  const parent = mkdtempSync(join(tmpdir(), 'meicode-clones-'))
  const folder = (path: string | null) =>
    app.evaluate(({ dialog }, path) => void (dialog.showOpenDialog = (async () => ({ canceled: !path, filePaths: path ? [path] : [] })) as never), path)
  const choose = async (label: string | RegExp, typed?: string) => {
    await page.getByRole('button', { name: 'Clone Repository…' }).click()
    if (typed) await page.getByPlaceholder(/Clone a repository|Type owner/).fill(typed)
    await page.getByRole('option', { name: label }).first().click()
  }
  await folder(null)
  await choose(/o\/r.*private/)
  await page.waitForTimeout(400)
  await folder(parent)
  await choose('Clone "file:///c:/x"', 'file:///c:/x')
  await expect(page.getByText('cannot be cloned')).toBeVisible()

  await answers(app, 1)
  const opened = app.waitForEvent('window')
  await choose(/o\/r/)
  const second = await opened
  await expect(second.getByRole('treeitem', { name: 'hello.txt' })).toBeVisible()
  expect(await second.evaluate(() => window.meicode.lsp.trusted())).toBeNull()
  expect(git(join(parent, 'r'), 'remote', 'get-url', 'origin')).toBe('https://github.com/o/r.git')

  await choose(/o\/r/)
  await expect(page.getByText('already exists')).toBeVisible()
  await answers(app, 0)
  await choose('Clone "https://example.test/x/other.git"', 'https://example.test/x/other.git')
  await expect(page.getByRole('treeitem', { name: 'hello.txt' })).toBeVisible()
  expect(existsSync(join(parent, 'other', 'hello.txt'))).toBe(true)
  await app.close()
  hub.close()
})

test('a push step that switches the branch publishes nothing', async () => {
  const hub = await fakeGitHub()
  const { repo, bare } = repoOnGitHub({ '.meicode/workflow.json': JSON.stringify(FLOW([{ on: 'push', run: 'git switch -q private', required: true }])) })
  git(repo, 'branch', 'private')
  git(repo, 'switch', '-q', '-c', 'feature/x')
  commit(repo, 'b.txt', 'One')
  const { app, page } = await launch(repo, profileDir(), hub.env)
  await signIn(page, hub)
  const says = { ok: false, output: expect.stringContaining('You switched to private meanwhile') }
  await answers(app, 0, 0, 0)
  expect(await page.evaluate(() => window.meicode.github.createPull({ title: 'T', body: '', base: 'main', draft: false }))).toMatchObject(says)
  git(repo, 'switch', '-q', 'feature/x')
  expect(await page.evaluate(() => window.meicode.git.push(true))).toMatchObject(says)
  expect([remote(bare, 'private'), remote(bare, 'feature/x')]).toEqual(['', ''])
  expect(hub.state.pulls).toEqual([])
  await app.close()
  hub.close()
})

test('a branch that follows its base is not pushed onto it', async () => {
  const hub = await fakeGitHub()
  const { repo, bare } = repoOnGitHub()
  git(repo, 'switch', '-q', '-c', 'feat', 'origin/main')
  git(repo, 'config', 'push.default', 'upstream')
  commit(repo, 'b.txt', 'One')
  const main = remote(bare, 'main')
  const { app, page } = await launch(repo, profileDir(), hub.env)
  await signIn(page, hub)
  const create = () => page.evaluate(() => window.meicode.github.createPull({ title: 'T', body: '', base: 'main', draft: false }))
  expect(await create()).toMatchObject({ ok: false, output: 'feat follows main, so a push would go there. Run "Git: Publish Branch" first.' })
  git(repo, 'branch', '-q', '--set-upstream-to', 'main')
  expect(await create()).toMatchObject({ ok: false, output: 'feat follows main, so a push would go there. Run "Git: Publish Branch" first.' })
  expect([remote(bare, 'main'), remote(bare, 'feat')]).toEqual([main, ''])
  expect(hub.state.pulls).toEqual([])
  expect(await page.evaluate(() => window.meicode.git.push(true))).toMatchObject({ ok: true })
  expect(await create()).toMatchObject({ ok: true, url: `${hub.url}/o/r/pull/100` })
  expect(remote(bare, 'main')).toBe(main)
  await app.close()
  hub.close()
})
