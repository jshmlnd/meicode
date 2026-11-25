import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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
