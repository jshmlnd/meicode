import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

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
