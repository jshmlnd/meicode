import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { command, launch, tempRepo } from './fixtures'

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()

test('stage, commit, branch, publish', async () => {
  const dir = tempRepo({ 'a.txt': 'x\n' })
  git(dir, 'config', 'push.autoSetupRemote', 'false')
  const bare = mkdtempSync(join(tmpdir(), 'meicode-bare-'))
  git(bare, 'init', '--bare', '-b', 'main')
  git(dir, 'remote', 'add', 'origin', bare)
  const { app, page } = await launch(dir)
  await expect(page.getByRole('button', { name: /^main\b.*, Switch branch$/ })).toBeVisible()
  await page.keyboard.press('Control+Shift+G')
  writeFileSync(join(dir, 'a.txt'), 'changed\n')
  writeFileSync(join(dir, 'new.txt'), 'n\n')
  const changes = page.getByRole('region', { name: /^Changes/ }).last()
  await expect(changes.getByRole('button', { name: 'a.txt', exact: true })).toBeVisible()
  await expect(changes.getByRole('button', { name: 'new.txt', exact: true })).toBeVisible()
  await changes.getByRole('button', { name: 'Stage a.txt' }).click()
  await expect(page.getByRole('region', { name: /^Staged Changes/ }).getByRole('button', { name: 'a.txt', exact: true })).toBeVisible()
  await page.screenshot({ path: 'test-results/scm.png' })
  await page.getByRole('textbox', { name: 'Commit message' }).fill('my change')
  await page.keyboard.press('Control+Enter')
  await expect(page.getByRole('textbox', { name: 'Commit message' })).toHaveValue('')
  expect(git(dir, 'log', '-1', '--format=%s')).toBe('my change')
  expect(git(dir, 'status', '--porcelain')).toBe('?? new.txt')

  await page.getByRole('button', { name: /^main\b.*, Switch branch$/ }).click()
  // This one opens a second picker, which starts empty and stays open.
  await page.getByRole('option', { name: '+ Create new branch…' }).click()
  await expect(page.getByRole('combobox', { name: 'Type a name for the new branch' })).toHaveValue('')
  await expect(page.getByRole('option')).toHaveText(['Type a name first'])
  await page.getByRole('combobox').fill('feat/one')
  await expect(page.getByRole('option')).toHaveText(['Create "feat/one"'])
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: /^feat\/one\b.*, Switch branch$/ })).toBeVisible()

  await command(page, 'Git: Push')
  await page.getByRole('button', { name: 'Publish Branch' }).click()
  await expect(page.getByRole('button', { name: 'Publish Branch' })).toBeHidden()
  expect(git(bare, 'log', '-1', '--format=%s', 'feat/one')).toBe('my change')

  // A commit made outside shows up by itself.
  git(dir, 'add', '-A')
  git(dir, 'commit', '-m', 'outside')
  await expect(changes.getByRole('button', { name: 'new.txt', exact: true })).toBeHidden()
  await app.close()
})

test('a folder without git says so', async () => {
  const { app, page } = await launch(mkdtempSync(join(tmpdir(), 'meicode-plain-')))
  await expect(page.getByRole('tree')).toBeVisible()
  await page.keyboard.press('Control+Shift+G')
  await expect(page.getByText('This folder is not a git repository.')).toBeVisible()
  await app.close()
})

test('conflicts are kept apart and only staged when marked resolved', async () => {
  const dir = tempRepo({ 'a.txt': 'base\n', 'b.txt': 'b\n' })
  git(dir, 'switch', '-c', 'theirs')
  writeFileSync(join(dir, 'a.txt'), 'theirs\n')
  git(dir, 'commit', '-am', 'theirs')
  git(dir, 'switch', 'main')
  writeFileSync(join(dir, 'a.txt'), 'ours\n')
  git(dir, 'commit', '-am', 'ours')
  try { git(dir, 'merge', 'theirs') } catch { /* conflicts, as wanted */ }
  writeFileSync(join(dir, 'b.txt'), 'changed\n')
  const { app, page } = await launch(dir)
  await expect(page.getByRole('button', { name: /^main\b.*, Switch branch$/ })).toBeVisible()
  await page.keyboard.press('Control+Shift+G')
  const conflicts = page.getByRole('region', { name: /^Merge Conflicts/ })
  await expect(conflicts.getByRole('button', { name: 'a.txt', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Stage all' }).click()
  await expect(page.getByRole('region', { name: /^Staged Changes/ }).getByRole('button', { name: 'b.txt', exact: true })).toBeVisible()
  expect(git(dir, 'ls-files', '-u')).not.toBe('')
  await app.evaluate(({ dialog }) => void (dialog.showMessageBox = (async () => ({ response: 0 })) as never))
  await conflicts.getByRole('button', { name: 'Mark Resolved' }).click()
  await expect(conflicts).toBeHidden()
  expect(git(dir, 'ls-files', '-u')).toBe('')
  await app.close()
})

test('a change outside the opened subfolder is explained, not shown as deleted', async () => {
  const dir = tempRepo({ 'app/a.txt': 'a\n', 'top.txt': 't\n' })
  writeFileSync(join(dir, 'top.txt'), 'changed\n')
  const { app, page } = await launch(join(dir, 'app'))
  await expect(page.getByRole('button', { name: /^main\b.*, Switch branch$/ })).toBeVisible()
  await page.keyboard.press('Control+Shift+G')
  await page.getByRole('button', { name: '../top.txt', exact: true }).click()
  await expect(page.getByText(/outside the opened folder/)).toBeVisible()
  await app.close()
})
