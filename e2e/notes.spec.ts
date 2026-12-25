import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

const bar = (page: Page) => page.getByRole('complementary', { name: 'AI, Notes and TODO' })
/** The headings of the repositories, with how many items each has. */
const heads = (page: Page) => bar(page).getByRole('heading').getByRole('button')
const menu = async (page: Page, row: string, item: string) => {
  await bar(page).getByText(row, { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: item }).click()
}
const addTodo = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'New TODO' }).fill(text)
  await page.keyboard.press('Enter')
  await expect(bar(page).getByText(text, { exact: true })).toBeVisible()
}

const addNote = async (page: Page, title: string) => {
  await page.getByRole('tab', { name: 'Notes', exact: true }).click()
  await page.getByRole('textbox', { name: 'New note' }).fill(title)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: title, selected: true })).toBeVisible()
}

test('items belong to the repo they were added in, and every window sees them', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const dir = tempRepo({ 'sub/a.txt': 'x' })
  const first = await launch(join(dir, 'sub'), profile)
  const id = await first.page.evaluate(() => window.meicode.notes.add('todo', 'from a subfolder'))
  await first.app.close()

  const { app, page } = await launch(dir, profile)
  const list = () => page.evaluate(() => window.meicode.notes.list())
  const { current, repos, items } = await list()
  expect(repos).toHaveLength(1)
  expect(items).toEqual([{ id, kind: 'todo', repoId: current, text: 'from a subfolder', done: false }])

  // Opening the repo a window already shows does not make another window.
  await page.evaluate((repo) => window.meicode.notes.openRepo(repo!), current)
  expect(app.windows()).toHaveLength(1)

  const [other] = await Promise.all([app.waitForEvent('window'), page.evaluate(() => window.meicode.workspace.newWindow())])
  await other.waitForFunction(() => 'meicode' in window)
  const told = page.evaluate(() => new Promise<void>((done) => window.meicode.notes.onChange(done)))
  await other.evaluate(() => window.meicode.notes.add('note', 'no folder here'))
  await told
  expect((await list()).items[1]).toMatchObject({ text: 'no folder here', repoId: null })
  await app.close()
})

test('TODO: add, tick, rename, clear done, delete', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const { app, page } = await launch(dir)
  await addTodo(page, 'write tests')
  await addTodo(page, 'ship v1.2 today')
  const head = heads(page)
  await expect(head).toHaveText(`${basename(dir)}2`)
  await bar(page).getByRole('checkbox', { name: 'write tests' }).check()
  await expect(bar(page).getByText('write tests')).toHaveCSS('text-decoration-line', 'line-through')

  await menu(page, 'ship v1.2 today', 'Rename')
  const input = bar(page).getByRole('textbox', { name: 'Name' })
  await expect(input).toBeFocused()
  await page.keyboard.type('ship it') // the whole text is selected
  await page.keyboard.press('Enter')
  await expect(bar(page).getByText('ship it', { exact: true })).toBeVisible()

  await menu(page, 'ship it', 'Rename')
  await expect(input).toBeFocused()
  await page.keyboard.type('no')
  await page.keyboard.press('Escape')
  await expect(bar(page).getByText('ship it', { exact: true })).toBeVisible()

  await bar(page).getByRole('button', { name: 'Clear done' }).click()
  await expect(bar(page).getByText('write tests')).toBeHidden()
  await expect(bar(page).getByRole('button', { name: 'Clear done' })).toBeHidden()
  await menu(page, 'ship it', 'Delete')
  await expect(head).toHaveCount(0)
  await app.close()
})

test('TODO: move to General and back, open another repository', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const [one, two] = [tempRepo({ 'a.txt': 'x' }), tempRepo({ 'b.txt': 'x' })]
  const first = await launch(one, profile)
  await addTodo(first.page, 'mine')
  await first.app.close()
  const { app, page } = await launch(two, profile)
  await addTodo(page, 'roaming')
  await menu(page, 'roaming', 'Move to repository…')
  await page.getByRole('option', { name: 'General' }).click()
  await expect(heads(page).last()).toHaveText('General1')
  await menu(page, 'roaming', 'Move to repository…')
  await page.getByRole('option', { name: basename(one) }).click()
  await expect(heads(page)).toHaveText([`${basename(one)}2`])
  const opened = app.waitForEvent('window')
  await menu(page, 'mine', 'Open repository')
  await expect((await opened).getByRole('treeitem', { name: 'a.txt' })).toBeVisible()
  await app.close()
})

test('the right bar toggles', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await expect(bar(page)).toBeVisible()
  await page.keyboard.press('Control+Alt+b')
  await expect(bar(page)).toBeHidden()
  await page.getByRole('button', { name: 'AI, Notes and TODO' }).click()
  await expect(bar(page)).toBeVisible()
  await app.close()
})

test('a damaged database is reported, left alone, and does not stop the editor', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const db = join(profile, 'meicode.db')
  const text = 'not a database '.repeat(100)
  writeFileSync(db, text)
  const { app, page } = await launch(tempRepo({ 'a.txt': 'hello\n' }), profile)
  await expect(bar(page)).toContainText('file is not a database')
  await page.getByRole('treeitem', { name: 'a.txt' }).click()
  await expect(page.locator('.view-lines')).toContainText('hello')
  await app.close()
  expect(readFileSync(db, 'utf8')).toBe(text)
})

test('a note: create, write, rename, reopen', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const dir = tempRepo({ 'a.txt': 'x' })
  const first = await launch(dir, profile)
  await addNote(first.page, 'Ideas')
  await first.page.locator('.monaco-editor').first().click()
  await first.page.keyboard.type('remember the milk')
  await expect(first.page.getByRole('tab', { name: 'Ideas, unsaved' })).toBeVisible()
  await first.page.keyboard.press('Control+s')
  await expect(first.page.getByRole('tab', { name: 'Ideas', exact: true })).toBeVisible()
  await menu(first.page, 'Ideas', 'Rename')
  await expect(bar(first.page).getByRole('textbox', { name: 'Name' })).toBeFocused()
  await first.page.keyboard.type('Plans')
  await first.page.keyboard.press('Enter')
  await expect(first.page.getByRole('tab', { name: 'Plans' })).toBeVisible()
  expect(execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' })).toBe('')
  await first.app.close()

  const { app, page } = await launch(dir, profile)
  await page.getByRole('tab', { name: 'Notes', exact: true }).click()
  await bar(page).getByRole('button', { name: 'Plans' }).click()
  await expect(page.locator('.view-lines')).toContainText('remember the milk')
  await app.close()
})

test('deleting a note closes its clean tabs; unsaved edits in another window stay and say why they cannot save', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await addNote(page, 'Doomed')
  const [other] = await Promise.all([app.waitForEvent('window'), page.evaluate(() => window.meicode.workspace.newWindow())])
  await other.getByRole('tab', { name: 'Notes', exact: true }).click()
  await bar(other).getByRole('button', { name: 'Doomed' }).click()
  await other.locator('.monaco-editor').first().click()
  await other.keyboard.type('precious')
  await menu(page, 'Doomed', 'Delete')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Doomed' })).toBeHidden()
  await expect(bar(other).getByRole('button', { name: 'Doomed' })).toBeHidden()
  await expect(other.locator('.view-lines')).toContainText('precious')
  await other.keyboard.press('Control+s')
  await expect(other.getByText('This note was deleted.')).toBeVisible()
  await app.evaluate(({ dialog }) => void (dialog.showMessageBoxSync = () => 0)) // close anyway
  await app.close()
})

test('a note previews as Markdown; its links open in the browser', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => void ((globalThis as { opened?: string }).opened = url)
  })
  await addNote(page, 'Links')
  await page.locator('.monaco-editor').first().click()
  await page.keyboard.type('# Title\n\n[site](https://example.com/x) and [local](file:///C:/x)')
  await page.getByRole('button', { name: 'Toggle Markdown preview' }).click()
  const preview = page.locator('.markdown-preview')
  await expect(preview.getByRole('heading', { name: 'Title' })).toBeVisible()
  await expect(page.locator('.monaco-editor').first()).toBeHidden()
  await preview.getByRole('link', { name: 'site' }).click()
  const opened = () => app.evaluate(() => (globalThis as { opened?: string }).opened)
  await expect.poll(opened).toBe('https://example.com/x')
  // The preview drops file links, and the main process refuses them too.
  await expect(preview.getByRole('link', { name: 'local' })).toHaveCount(0)
  await page.evaluate(() => void window.open('file:///C:/x'))
  expect(await opened()).toBe('https://example.com/x')
  expect(await page.title()).toContain('meicode')

  // Beside its text, the preview follows the typing.
  await page.getByRole('button', { name: 'Toggle Markdown preview' }).click()
  await page.getByRole('button', { name: 'Split editor right' }).click()
  await page.getByRole('button', { name: 'Toggle Markdown preview' }).last().click()
  await page.locator('.monaco-editor').first().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('# New heading\n\n')
  await expect(preview.getByRole('heading', { name: 'New heading' })).toBeVisible()
  await app.evaluate(({ dialog }) => void (dialog.showMessageBoxSync = () => 0))
  await app.close()
})

test('a new note opens ready to type, even in a group that shows previews', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await addNote(page, 'First')
  await page.getByRole('button', { name: 'Toggle Markdown preview' }).click()
  await addNote(page, 'Second')
  await expect(page.locator('.markdown-preview')).toBeHidden()
  await page.locator('.monaco-editor.focused').waitFor()
  await page.keyboard.type('typed')
  await expect(page.locator('.view-lines')).toContainText('typed')
  await app.evaluate(({ dialog }) => void (dialog.showMessageBoxSync = () => 0))
  await app.close()
})
