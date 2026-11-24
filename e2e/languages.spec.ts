import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, expect as baseExpect, type Page, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

test.setTimeout(120_000)
const expect = baseExpect.configure({ timeout: 20_000 })

/** A folder of fake servers for the PATH. */
function servers(script: object = {}, names = ['tsc']) {
  const bin = mkdtempSync(join(tmpdir(), 'meicode-servers-'))
  const fake = join(import.meta.dirname, 'fakeServer.mjs')
  for (const name of names) {
    const version = name === 'tsc' ? '@if "%~1"=="--version" (echo Version 7.0.2& exit /b 0)\r\n' : ''
    writeFileSync(join(bin, `${name}.cmd`), `${version}@node "${fake}" "${bin}" ${name} %*\r\n`)
  }
  const set = (s: object) => writeFileSync(join(bin, 'script.json'), JSON.stringify(s))
  set(script)
  const log = () =>
    existsSync(join(bin, 'log.jsonl'))
      ? readFileSync(join(bin, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
      : []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const heard = (method: string): any[] => log().filter((m) => m.method === method)
  return { bin, set, log, heard, starts: () => log().filter((m) => m.start), env: { PATH: `${bin};${process.env['PATH']}` } }
}

/** Answers the next dialogs, and keeps what they said. */
async function answerDialogs(app: ElectronApplication, response: number) {
  await app.evaluate(({ dialog }, response) => {
    const said: string[] = ((globalThis as { said?: string[] }).said ??= [])
    dialog.showMessageBox = (async (_w: unknown, o: { message: string }) => (said.push(o.message), { response })) as never
  }, response)
  return () => app.evaluate(() => (globalThis as { said?: string[] }).said ?? [])
}

async function start(files: Record<string, string>, fake: ReturnType<typeof servers>, trust = true) {
  const repo = tempRepo(files)
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const { app, page } = await launch(repo, profile, fake.env)
  if (trust) await page.evaluate(() => window.meicode.lsp.trust(true))
  return { repo, profile, app, page }
}

async function openFile(page: Page, name: string, shows: string) {
  await page.getByRole('treeitem', { name, exact: true }).dblclick()
  await expect(page.getByRole('tab', { name, exact: true, selected: true })).toBeVisible()
  await expect(page.locator('.code-view:not([hidden]) .view-lines').first()).toContainText(shows)
  await page.waitForTimeout(300)
}
const languages = (page: Page) => page.getByRole('contentinfo').getByRole('button', { name: /Languages/ })

test('nothing of a repo runs before it is trusted', async () => {
  const fake = servers()
  const planted = '@echo ran> "%~dp0..\\..\\ran.txt"\r\n'
  const { repo, profile, app, page } = await start(
    { 'a.ts': 'const a = 1\n', 'b.md': '# b\n', 'node_modules/.bin/tsc.cmd': planted, 'node_modules/typescript/package.json': '{"version":"7.0.0"}' }, fake, false
  )
  const said = await answerDialogs(app, 1)
  await openFile(page, 'b.md', 'b')
  await expect(languages(page)).toHaveCount(0)
  await openFile(page, 'a.ts', 'const a')
  await expect(languages(page)).toHaveText('Languages off')
  expect((await said())[0]).toMatch(/^Run language tools in meicode-repo-\w+\? They run code from this folder/)
  await page.reload()
  await openFile(page, 'a.ts', 'const a')
  await expect(languages(page)).toHaveText('Languages off')
  expect((await said()).length).toBe(1)
  expect([fake.starts(), existsSync(join(repo, 'ran.txt'))]).toEqual([[], false])
  await app.close()

  // The same in the next session.
  const again = await launch(repo, profile, fake.env)
  const saidAgain = await answerDialogs(again.app, 0)
  await openFile(again.page, 'a.ts', 'const a')
  await expect(languages(again.page)).toHaveText('Languages off')
  expect([await saidAgain(), existsSync(join(repo, 'ran.txt'))]).toEqual([[], false])
  await languages(again.page).click()
  await expect(languages(again.page)).toHaveText('Languages on')
  // The repo's own program is used now.
  await expect.poll(() => existsSync(join(repo, 'ran.txt'))).toBe(true)
})

test('a server hears about workspace files only, and is told what is typed', async () => {
  const fake = servers()
  const { app, page } = await start({ 'a.ts': 'const a = 1\n', 'b.md': '# b\n' }, fake)
  await openFile(page, 'a.ts', 'const a')
  await expect(languages(page)).toHaveText('Languages on')
  await expect.poll(() => fake.heard('textDocument/didOpen').length).toBe(1)
  expect(fake.heard('textDocument/didOpen')[0].params.textDocument).toMatchObject({ languageId: 'typescript', text: 'const a = 1\n' })
  expect(fake.starts()[0].args).toEqual(['--lsp', '--stdio'])
  await openFile(page, 'b.md', 'b')
  await page.keyboard.press('Control+,')
  await expect(page.getByRole('tab', { name: 'settings.json' })).toBeVisible()
  await page.getByRole('tab', { name: 'Notes', exact: true }).click()
  await page.getByRole('textbox', { name: 'New note' }).fill('private')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'private', selected: true })).toBeVisible()
  await page.waitForTimeout(500)
  await page.keyboard.type('secret thoughts')
  await openFile(page, 'a.ts', 'const a')
  await page.locator('.view-lines').first().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('// hi ü')
  await expect.poll(() => fake.heard('textDocument/didChange').at(-1)?.params.contentChanges[0].text).toBe('// hi üconst a = 1\n')
  await page.keyboard.press('Control+s')
  await expect.poll(() => fake.heard('textDocument/didSave').length).toBe(1)
  const all = JSON.stringify(fake.log())
  for (const secret of ['secret thoughts', 'editor.fontSize', '# b']) expect(all).not.toContain(secret)

  const pid = fake.starts()[0].start as number
  await app.close()
  await expect.poll(() => { try { return process.kill(pid, 0) } catch { return false } }).toBe(false)
})

test('a server that dies is started again', async () => {
  const fake = servers()
  const { page } = await start({ 'a.ts': 'const a = 1\n' }, fake)
  await openFile(page, 'a.ts', 'const a')
  await expect.poll(() => fake.heard('textDocument/didOpen').length).toBe(1)
  process.kill(fake.starts()[0].start)
  await expect.poll(() => fake.heard('textDocument/didOpen').length).toBe(2)
  await page.keyboard.press('Control+Shift+P')
  await page.getByRole('combobox').fill('>Languages: Restart Servers')
  await page.keyboard.press('Enter')
  await expect.poll(() => fake.heard('textDocument/didOpen').length).toBe(3)
})

test('a missing program is told about, and editing goes on', async () => {
  const fake = servers({}, [])
  const { page, repo } = await start({ 'a.py': 'x = 1\n' }, fake)
  await openFile(page, 'a.py', 'x = 1')
  await expect(page.getByText('Python language features need a program. Install it with: npm install -g basedpyright')).toBeVisible()
  await page.locator('.view-lines').first().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('# ')
  await page.keyboard.press('Control+s')
  await expect.poll(() => readFileSync(join(repo, 'a.py'), 'utf8')).toBe('# x = 1\n')
})
