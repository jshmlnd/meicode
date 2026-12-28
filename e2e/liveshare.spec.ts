import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, expect as baseExpect, type Page, test } from '@playwright/test'
import { command, launch, signalServer, tempRepo } from './fixtures'

test.setTimeout(120_000)
const expect = baseExpect.configure({ timeout: 20_000 })

/** Two apps on this computer talk to each other over a real WebRTC connection; only the signaling room is local and fake of the Worker. */
async function party(name: string, server: string | null, folder?: string) {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ 'updates.checkAtStart': false, 'liveshare.server': server, 'liveshare.name': name }))
  return launch(folder, profile, undefined, ['--disable-features=WebRtcHideLocalIpsWithMdns'])
}

async function answer(app: ElectronApplication, response: number) {
  await app.evaluate(({ dialog }, response) => {
    const said: string[] = ((globalThis as { said?: string[] }).said ??= [])
    dialog.showMessageBox = (async (_w: unknown, o: { message: string }) => (said.push(o.message), { response })) as never
  }, response)
  return () => app.evaluate(() => (globalThis as { said?: string[] }).said ?? [])
}

const FILES = { 'a.txt': 'alpha\nbeta\n', 'b.txt': 'second file\n', 'src/c.ts': 'export const c = 1\n' }

async function share(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'LiveShare', exact: true }).click()
  await page.getByRole('button', { name: 'Share This Folder' }).click()
  const code = page.getByLabel('Session code')
  await expect(code).toHaveText(/^[A-Z2-9]{8}$/)
  return (await code.textContent())!
}

/** Joins from the guest app's first window; returns the window that is opened to take part. */
async function joinWith(app: ElectronApplication, page: Page, code: string): Promise<Page> {
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible()
  await page.keyboard.press('Control+Shift+P')
  await page.getByRole('combobox').fill('>LiveShare: Join')
  await page.keyboard.press('Enter')
  await page.getByRole('combobox').fill(code)
  const [joined] = await Promise.all([app.waitForEvent('window'), page.keyboard.press('Enter')])
  await joined.waitForLoadState()
  return joined
}

const editorText = (page: Page) => page.locator('.code-view:not([hidden]) .view-lines')
async function open(page: Page, name: string) {
  const explorer = page.getByRole('button', { name: 'Explorer', exact: true })
  if ((await explorer.getAttribute('aria-pressed')) !== 'true') await explorer.click()
  await page.getByRole('treeitem', { name, exact: true }).click()
  await expect(page.getByRole('tab', { name, exact: true, selected: true })).toBeVisible()
  await editorText(page).first().click()
}
const people = (page: Page) => page.getByRole('list', { name: 'People' })

async function session(approve = 0) {
  const server = await signalServer()
  const repo = tempRepo(FILES)
  const host = await party('Host', server, repo)
  await expect(host.page.getByRole('treeitem').first()).toBeVisible()
  await answer(host.app, approve)
  const code = await share(host.page)
  const guestApp = await party('Ann', server)
  return { server, repo, host, code, guestApp }
}

test('a guest browses, edits with the host, and saves to the host disk', async () => {
  const { repo, host, code, guestApp } = await session()
  const guest = await joinWith(guestApp.app, guestApp.page, code)

  // What the guest sees and cannot do.
  await expect(guest.getByRole('treeitem', { name: 'a.txt', exact: true })).toBeVisible()
  await expect(guest.getByRole('treeitem', { name: '.git' })).toHaveCount(0)
  await expect(guest.getByRole('button', { name: /New (file|folder)/ })).toHaveCount(0)
  for (const view of ['Search', 'Source Control', 'Run and Debug', 'GitHub', 'Workflow', 'AI, Notes and TODO (Ctrl+Alt+B)'])
    await expect(guest.getByRole('button', { name: view, exact: true })).toHaveCount(0)
  await expect(guest.getByRole('button', { name: 'LiveShare', exact: true })).toBeVisible()
  await expect(people(host.page).getByRole('listitem')).toHaveCount(2)

  // Typing in either window shows in the other.
  await open(host.page, 'a.txt')
  await open(guest, 'a.txt')
  await expect(editorText(guest).first()).toContainText('alpha')
  await guest.keyboard.press('Control+End')
  await guest.keyboard.type('FROMGUEST')
  await expect(editorText(host.page).first()).toContainText('FROMGUEST')
  await host.page.keyboard.press('Control+Home')
  await host.page.keyboard.type('FROMHOST ')
  await expect(editorText(guest).first()).toContainText(/FROMHOST\s(Host)?alpha/)

  // The other person's cursor is drawn with their name.
  await expect(guest.locator('.ls-label')).toHaveText('Host')

  // Undo takes back only what this person typed.
  await guest.keyboard.press('Control+z')
  await expect(editorText(host.page).first()).not.toContainText('FROMGUEST')
  await expect(editorText(host.page).first()).toContainText('FROMHOST')

  // Saving in the guest window writes the host's file.
  await guest.keyboard.press('Control+s')
  await expect.poll(() => readFileSync(join(repo, 'a.txt'), 'utf8')).toContain('FROMHOST alpha')
  await expect(host.page.getByRole('tab', { name: 'a.txt', exact: true })).toBeVisible()
  await host.app.close()
  await guestApp.app.close()
})

test('following takes you where the other person is, and picking a tab stops it', async () => {
  const { host, code, guestApp } = await session()
  const guest = await joinWith(guestApp.app, guestApp.page, code)
  await expect(guest.getByRole('treeitem', { name: 'a.txt', exact: true })).toBeVisible()
  await open(host.page, 'a.txt')
  await open(guest, 'a.txt')

  await guest.getByRole('button', { name: 'LiveShare', exact: true }).click()
  const follow = people(guest).getByRole('listitem').filter({ hasText: 'Host' }).getByRole('button', { name: 'Follow' })
  await follow.click()
  await expect(follow).toHaveAttribute('aria-pressed', 'true')
  await open(host.page, 'b.txt')
  await expect(guest.getByRole('tab', { name: 'b.txt', exact: true, selected: true })).toBeVisible()

  await guest.getByRole('tab', { name: 'a.txt', exact: true }).click()
  await expect(follow).toHaveAttribute('aria-pressed', 'false')
  await host.app.close()
  await guestApp.app.close()
})

test('a joiner the host does not allow gets nothing', async () => {
  const { host, code, guestApp } = await session(1)
  const guest = await joinWith(guestApp.app, guestApp.page, code)
  await expect(guest.getByRole('alert')).toContainText('did not let you in')
  await expect(guest.getByRole('treeitem')).toHaveCount(0)
  await expect(people(host.page).getByRole('listitem')).toHaveCount(1)
  await host.app.close()
  await guestApp.app.close()
})

test('the host asks with the name, and says what the guest may do', async () => {
  const server = await signalServer()
  const host = await party('Host', server, tempRepo(FILES))
  const said = await answer(host.app, 1)
  const code = await share(host.page)
  const guestApp = await party('Ann', server)
  await joinWith(guestApp.app, guestApp.page, code)
  await expect.poll(async () => (await said())[0] ?? '').toContain('Ann wants to join')
  expect((await said())[0]).toContain('except .git')
  await host.app.close()
  await guestApp.app.close()
})

test('stopping ends the session for the guest, who cannot save any more', async () => {
  const { host, code, guestApp } = await session()
  const guest = await joinWith(guestApp.app, guestApp.page, code)
  await expect(guest.getByRole('treeitem', { name: 'a.txt', exact: true })).toBeVisible()
  await open(guest, 'a.txt')
  await guest.keyboard.type('X')
  await host.page.getByRole('button', { name: 'Stop Sharing' }).click()
  await guest.getByRole('button', { name: 'LiveShare', exact: true }).click()
  await expect(guest.getByTestId('side').getByRole('status')).toContainText(/ended|lost/)
  await guest.keyboard.press('Control+s')
  await expect(guest.getByRole('tab', { name: /a\.txt/ })).toBeVisible()
  await host.app.close()
  await guestApp.app.close()
})

test('the host window closing ends the guest; a guest leaving leaves the host sharing', async () => {
  const { host, code, guestApp } = await session()
  const guest = await joinWith(guestApp.app, guestApp.page, code)
  await expect(guest.getByRole('treeitem', { name: 'a.txt', exact: true })).toBeVisible()
  await expect(people(host.page).getByRole('listitem')).toHaveCount(2)
  await guest.close()
  await expect(people(host.page).getByRole('listitem')).toHaveCount(1)
  await expect(host.page.getByRole('button', { name: 'Stop Sharing' })).toBeVisible()
  await host.app.close()
  await guestApp.app.close()
})

test('without a server it says how to set one up', async () => {
  const { app, page } = await party('Host', null, tempRepo(FILES))
  await expect(page.getByRole('treeitem').first()).toBeVisible()
  await page.getByRole('button', { name: 'LiveShare', exact: true }).click()
  await page.getByRole('button', { name: 'Share This Folder' }).click()
  await expect(page.getByRole('alert')).toContainText('liveshare.server')
  await app.close()
})

test('the Edit menu, too, undoes only what this person typed', async () => {
  const { host, code, guestApp } = await session()
  const guest = await joinWith(guestApp.app, guestApp.page, code)
  await expect(guest.getByRole('treeitem', { name: 'a.txt', exact: true })).toBeVisible()
  await open(host.page, 'a.txt')
  await open(guest, 'a.txt')
  await host.page.keyboard.press('Control+End')
  await host.page.keyboard.type('FROMHOST')
  await expect(editorText(guest).first()).toContainText('FROMHOST')
  await guest.keyboard.press('Control+Home')
  await guest.keyboard.type('FROMGUEST')
  await expect(editorText(host.page).first()).toContainText('FROMGUEST')
  const menu = async (item: string) => {
    // While the last one fades out, a click only finishes closing it.
    await expect(guest.getByRole('menu')).toHaveCount(0)
    await guest.getByRole('menuitem', { name: 'Edit', exact: true }).click()
    await guest.getByRole('menuitem', { name: item }).click()
  }
  await menu('Undo')
  await expect(editorText(host.page).first()).not.toContainText('FROMGUEST')
  await expect(editorText(host.page).first()).toContainText('FROMHOST')
  await menu('Redo')
  await expect(editorText(host.page).first()).toContainText('FROMGUEST')
  await host.app.close()
  await guestApp.app.close()
})

test('a guest window says what it cannot do, and keeps an open preview when the host stops', async () => {
  const server = await signalServer()
  const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const repo = tempRepo({ ...FILES, 'read.md': '# Hello guest\n' })
  writeFileSync(join(repo, 'dot.png'), Buffer.from(pixel, 'base64'))
  const host = await party('Host', server, repo)
  await expect(host.page.getByRole('treeitem').first()).toBeVisible()
  await answer(host.app, 0)
  const code = await share(host.page)
  const guestApp = await party('Ann', server)
  const guest = await joinWith(guestApp.app, guestApp.page, code)

  // A view that works on a folder of this computer.
  await guest.getByRole('treeitem', { name: 'read.md', exact: true }).waitFor()
  await command(guest, 'View: Show Source Control')
  await expect(guest.getByTestId('side')).toContainText("Not available while you edit another person's folder.")
  await guest.getByRole('button', { name: 'Explorer', exact: true }).click()
  await guest.getByRole('treeitem', { name: 'dot.png', exact: true }).click()
  await expect(guest.getByText(/Could not open this file.*Not allowed in a shared session/)).toBeVisible()

  await guest.getByRole('treeitem', { name: 'read.md', exact: true }).click()
  await expect(guest.getByRole('tab', { name: 'read.md', exact: true, selected: true })).toBeVisible()
  await guest.getByRole('button', { name: 'Preview' }).click()
  await expect(guest.getByRole('heading', { name: 'Hello guest' })).toBeVisible()
  await host.app.close()
  await expect(guest.getByRole('contentinfo')).toContainText('Session ended')
  await expect(guest.getByRole('heading', { name: 'Hello guest' })).toBeVisible()
  await guest.getByRole('button', { name: 'Preview' }).click()
  await expect(editorText(guest).first()).toContainText('# Hello guest')
  await guestApp.app.close()
})
