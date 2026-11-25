import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as baseExpect, type Page, test } from '@playwright/test'
import { fakeModel } from './fakeModel'
import { launch, tempRepo } from './fixtures'

test.setTimeout(90_000)
const expect = baseExpect.configure({ timeout: 15_000 })

const profileDir = () => mkdtempSync(join(tmpdir(), 'meicode-profile-'))
const versions = (page: Page, path: string) =>
  page.evaluate(async (path) => {
    const { versions } = await window.meicode.history.list(path)
    return Promise.all(
      versions.map(async (v) => {
        const content = await window.meicode.history.content(path, v.id)
        return `${v.source}: ${content.kind === 'text' ? content.text : content.kind}`
      })
    )
  }, path)
async function openFile(page: Page, name: string) {
  await page.getByRole('treeitem', { name, exact: true }).click()
  await expect(page.getByRole('tab', { name, exact: true, selected: true })).toBeVisible()
  await expect(page.locator('.code-view:not([hidden]) .view-lines').first()).toBeVisible()
  await page.locator('.code-view:not([hidden]) .view-lines').first().click()
}
async function typeAndSave(page: Page, text: string) {
  await page.keyboard.press('Control+Home')
  await page.keyboard.type(text)
  await page.keyboard.press('Control+s')
  await expect(page.locator('.tab-close.unsaved')).toHaveCount(0)
}

test('every save keeps a version, and what was there before', async () => {
  const profile = profileDir()
  const repo = tempRepo({ 'a.txt': 'start' })
  const { app, page } = await launch(repo, profile)
  await openFile(page, 'a.txt')
  expect(await versions(page, 'a.txt')).toEqual([])
  await typeAndSave(page, '1')
  await typeAndSave(page, '2')
  await expect.poll(() => versions(page, 'a.txt')).toEqual(['save: 21start', 'save: 1start', 'before: start'])
  // Saving without a change is no version.
  await page.keyboard.press('Control+s')
  await page.waitForTimeout(700)
  // By another program.
  writeFileSync(join(repo, 'a.txt'), 'from elsewhere')
  await expect(page.locator('.code-view:not([hidden]) .view-lines')).toContainText('from')
  await typeAndSave(page, '3')
  await expect.poll(() => versions(page, 'a.txt')).toEqual(['save: 3from elsewhere', 'before: from elsewhere', 'save: 21start', 'save: 1start', 'before: start'])

  // The same file from another window, on a subfolder's parent.
  const told = page.evaluate(() => new Promise<string>((r) => window.meicode.history.onChange(() => r('told'))))
  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.meicode.workspace.newWindow())
  const second = await opened
  await second.evaluate((repo) => window.meicode.workspace.open(repo), repo)
  await expect(second.getByRole('treeitem', { name: 'a.txt' })).toBeVisible()
  expect(await versions(second, 'A.TXT')).toHaveLength(5)
  await second.evaluate(async () => {
    const f = await window.meicode.fs.read('a.txt')
    if (f.kind === 'text') await window.meicode.fs.write('a.txt', 'by the second', f.eol, f.bom, f.stamp)
  })
  expect(await told).toBe('told')
  // A conflict is still found.
  const result = await second.evaluate(() => window.meicode.fs.write('a.txt', 'x', '\n', false, 'old stamp'))
  expect(result).toEqual({ conflict: true })
  await app.close()

  const again = await launch(repo, profile)
  await expect(again.page.getByRole('treeitem', { name: 'a.txt' })).toBeVisible()
  expect((await versions(again.page, 'a.txt'))[0]).toBe('save: by the second')
  await again.app.close()
})

test('renaming, trash, and what has no history', async () => {
  const profile = profileDir()
  const repo = tempRepo({ 'src/a.txt': 'a', 'src2/a.txt': 'other', 'b.txt': 'b' })
  const { app, page } = await launch(repo, profile)
  await expect(page.getByRole('treeitem', { name: 'b.txt' })).toBeVisible()
  const write = (path: string, text: string) => page.evaluate(([path, text]) => window.meicode.fs.write(path!, text!, '\n', false), [path, text])
  await write('src/a.txt', 'A')
  await write('src2/a.txt', 'OTHER')
  await page.evaluate(() => window.meicode.fs.rename('src', 'lib'))
  expect(await versions(page, 'lib/a.txt')).toEqual(['save: A', 'before: a'])
  expect(await versions(page, 'src2/a.txt')).toEqual(['save: OTHER', 'before: other'])
  await page.evaluate(() => window.meicode.fs.rename('lib/a.txt', 'lib/z.txt'))
  expect(await versions(page, 'lib/z.txt')).toEqual(['save: A', 'before: a'])

  await app.evaluate(({ shell }) => void (shell.trashItem = async () => {}))
  await page.evaluate(() => window.meicode.fs.trash('b.txt'))
  expect(await versions(page, 'b.txt')).toEqual(['before: b'])
  rmSync(join(repo, 'b.txt'))
  expect(await page.evaluate(() => window.meicode.history.gone().then((l) => l.map((g) => g.path)))).toEqual(['b.txt'])

  // A subfolder's window sees its part, by its own names.
  const sub = await launch(join(repo, 'lib'), profile)
  await expect(sub.page.getByRole('treeitem', { name: 'z.txt' })).toBeVisible()
  expect(await versions(sub.page, 'z.txt')).toHaveLength(2)
  expect(await sub.page.evaluate(() => window.meicode.history.gone())).toEqual([])
  await sub.app.close()

  // Notes and settings are kept elsewhere.
  await page.evaluate(() => window.meicode.settings.set('editor.tabSize', 3))
  const id = await page.evaluate(() => window.meicode.notes.add('note', 'N'))
  await page.evaluate((id) => window.meicode.notes.write(id, 'text'), id)
  const all = await page.evaluate(async () => {
    const outside = ['../x', 'C:/x', 'D:/x', '\\\\server\\share\\x', 'a.txt:stream', '..']
    const said: string[] = []
    for (const path of outside) {
      const calls = [
        () => window.meicode.history.list(path), () => window.meicode.history.content(path, 1), () => window.meicode.history.restore(path, 1), () => window.meicode.history.forget(path)
      ]
      for (const call of calls) said.push(await call().then(() => `${path} allowed`, (e: Error) => (e.message.includes('outside workspace') ? 'refused' : e.message)))
    }
    return [...new Set(said)]
  })
  expect(all).toEqual(['refused'])
  await app.close()
})

test('the agent\'s changes and their revert are kept', async () => {
  const fake = await fakeModel({ tool: 'edit_file', args: { path: 'a.txt', find: 'old', replace: 'new' } }, { tool: 'delete_file', args: { path: 'b.txt' } }, { text: 'Finished.' })
  const profile = profileDir()
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ 'ai.ollama.url': fake.url }))
  const { app, page } = await launch(tempRepo({ 'a.txt': 'old\n', 'b.txt': 'b\n' }), profile)
  const bar = page.getByRole('complementary', { name: 'AI, Notes and TODO' })
  await bar.getByRole('tab', { name: 'AI' }).click()
  await bar.getByRole('button', { name: 'Agent model' }).click()
  await page.getByRole('option', { name: 'fake-1' }).click()
  await bar.getByRole('textbox', { name: 'Message' }).fill('go')
  await page.keyboard.press('Enter')
  await expect(bar).toContainText('Finished.')
  expect(await versions(page, 'a.txt')).toEqual(['agent: new\n', 'before: old\n'])
  expect(await versions(page, 'b.txt')).toEqual(['before: b\n'])
  await page.evaluate(async () => {
    const [{ id } = { id: '' }] = await window.meicode.agent.checkpoints()
    await window.meicode.agent.revert(id, 'a.txt')
  })
  expect(await versions(page, 'a.txt')).toEqual(['restore: old\n', 'agent: new\n', 'before: old\n'])
  await app.close()
  fake.close()
})

test('a restore brings the exact bytes back, and can be undone', async () => {
  const repo = tempRepo({ 'sub/a.txt': 'x' })
  const bytes = Buffer.from('\ufeffone\r\ntwo\n\0\xff', 'latin1')
  writeFileSync(join(repo, 'sub', 'a.txt'), bytes)
  const { app, page } = await launch(repo, profileDir())
  await expect(page.getByRole('treeitem', { name: 'sub' })).toBeVisible()
  await page.evaluate(() => window.meicode.fs.write('sub/a.txt', 'changed', '\n', false))
  const restore = (n: number) =>
    page.evaluate(async (n) => {
      const { versions } = await window.meicode.history.list('sub/a.txt')
      return window.meicode.history.restore('sub/a.txt', versions.at(n)!.id).then(() => 'done', (e: Error) => e.message)
    }, n)
  expect(await restore(-1)).toBe('done')
  expect(readFileSync(join(repo, 'sub', 'a.txt')).equals(bytes)).toBe(true)
  expect(await restore(1)).toBe('done')
  expect(readFileSync(join(repo, 'sub', 'a.txt'), 'utf8')).toBe('changed')
  rmSync(join(repo, 'sub'), { recursive: true })
  expect(await restore(0)).toBe('done')
  expect(readFileSync(join(repo, 'sub', 'a.txt'), 'utf8')).toBe('changed')
  rmSync(join(repo, 'sub'), { recursive: true })
  mkdirSync(join(repo, 'sub', 'a.txt'), { recursive: true })
  expect(await restore(0)).toContain('sub/a.txt is a folder now.')
  expect(await page.evaluate(() => window.meicode.history.restore('sub/a.txt', 99999).catch((e: Error) => e.message))).toContain('This version is gone.')
  await app.close()
})

for (const [what, spoil] of [
  ['the history folder', (profile: string) => writeFileSync(join(profile, 'history'), 'a file in its place')],
  ['the database', (profile: string) => writeFileSync(join(profile, 'meicode.db'), 'not a database '.repeat(100))]
] as const) {
  test(`saving works without ${what}, and Output says why once`, async () => {
    const profile = profileDir()
    spoil(profile)
    const repo = tempRepo({ 'a.txt': 'x', 'b.txt': 'y' })
    const { app, page } = await launch(repo, profile)
    await openFile(page, 'a.txt')
    await typeAndSave(page, '1')
    await typeAndSave(page, '2')
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('21x')
    await page.keyboard.press('Control+Shift+P')
    await page.getByPlaceholder('Type a command').fill('>View: Show Output')
    await page.keyboard.press('Enter')
    await expect(page.locator('.log')).toContainText('Local History could not keep a version.')
    expect((await page.locator('.log').innerText()).match(/could not keep/g)).toHaveLength(1)
    await page.evaluate(() => window.meicode.fs.rename('b.txt', 'c.txt'))
    expect(existsSync(join(repo, 'c.txt'))).toBe(true)
    await app.close()
  })
}

test('git is left alone', async () => {
  const repo = tempRepo({ 'a.txt': 'x' })
  const { app, page } = await launch(repo, profileDir())
  await openFile(page, 'a.txt')
  await typeAndSave(page, '1')
  expect(execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' })).toBe(' M a.txt\n')
  await app.close()
})
