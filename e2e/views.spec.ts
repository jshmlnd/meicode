import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, type Locator, type Page, test } from '@playwright/test'
import { launch, quietProfile, tempRepo } from './fixtures'

/** Shortcuts work once the window has drawn itself. */
const ready = (page: Page) => page.getByRole('tree').first().waitFor()
const run = async (page: Page, title: string) => {
  await ready(page)
  await page.keyboard.press('Control+Shift+P')
  await page.getByRole('combobox').last().fill(`>${title}`)
  await page.getByRole('option', { name: title }).first().click()
}
const group = (page: Page) => page.getByRole('region', { name: 'Editor group' })

test('JSON and tables can be previewed, also while they are typed', async () => {
  const { app, page } = await launch(
    tempRepo({ 'data.json': '{ "users": [{ "name": "Ada" }] }', 'list.csv': 'name,age\n"Lovelace, Ada",36\nBob,9\n', 'bad.json': '{ oops', 'empty.csv': '' })
  )
  const toggle = page.getByRole('button', { name: 'Preview', exact: true })
  await page.getByRole('treeitem', { name: 'data.json' }).click()
  await toggle.click()
  const tree = group(page).getByRole('tree', { name: 'Data' })
  await expect(tree).toContainText('users')
  await group(page).getByRole('searchbox', { name: 'Find keys and values' }).fill('ada')
  await expect(tree).toContainText('"Ada"')

  await page.getByRole('treeitem', { name: 'list.csv' }).click()
  const table = group(page).getByRole('grid', { name: 'Table' })
  await expect(table).toContainText('Lovelace, Ada')
  // Numbers sort as numbers: 9 comes before 36.
  await table.getByRole('columnheader', { name: 'age' }).getByRole('button', { name: 'age', exact: true }).click()
  await expect(table.getByRole('row').nth(1)).toContainText('Bob')

  await page.getByRole('treeitem', { name: 'bad.json' }).click()
  await expect(page.getByText(/It is not valid JSON/)).toBeVisible()
  await page.getByRole('treeitem', { name: 'empty.csv' }).click()
  await expect(page.getByText('The table is empty.')).toBeVisible()
  await toggle.click()
  await group(page).locator('.view-lines').click()
  await page.keyboard.type('one,two')
  await toggle.click()
  await expect(table.getByRole('columnheader', { name: 'two' })).toBeVisible()
  await app.close()
})

test('the TODO board: drag to another repository, tick, move and delete several', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const dir = tempRepo({ 'a.txt': 'x' })
  const { app, page } = await launch(dir, profile)
  await page.setViewportSize({ width: 1360, height: 820 })
  for (const text of ['first', 'second', 'third']) await page.evaluate((t) => window.meicode.notes.add('todo', t), text)
  await run(page, 'View: TODO Board')
  const board = page.getByRole('group', { name: 'TODO board' })
  const column = (name: string) => board.getByRole('region', { name })
  const card = (name: string) => board.getByRole('listitem', { name })
  const here = column(basename(dir))
  await expect(here.getByRole('listitem')).toHaveCount(3)

  const from = (await card('first').boundingBox())!
  const to = (await column('General').boundingBox())!
  await page.mouse.move(from.x + from.width - 12, from.y + 8)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 8 })
  await page.mouse.up()
  await expect(column('General').getByRole('listitem', { name: 'first' })).toBeVisible()
  const items = () => page.evaluate(async () => (await window.meicode.notes.list()).items)
  await expect.poll(async () => (await items()).find((i) => i.text === 'first')!.repoId).toBe(null)

  await board.getByRole('checkbox', { name: 'Done: first' }).check()
  await expect.poll(async () => (await items()).find((i) => i.text === 'first')!.done).toBe(true)

  // A press picks a card.
  await card('second').click({ position: { x: 120, y: 8 } })
  await card('third').click({ position: { x: 120, y: 8 } })
  const bar = page.getByRole('toolbar', { name: '2 TODOs picked' })
  await bar.getByRole('button', { name: 'Move…' }).click()
  await page.getByRole('option', { name: 'General' }).click()
  await expect(column('General').getByRole('listitem')).toHaveCount(3)
  await expect(bar).toBeHidden()

  await card('second').click({ position: { x: 120, y: 8 } })
  await page.getByRole('toolbar', { name: '1 TODO picked' }).getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(card('second')).toHaveCount(0)
  await expect.poll(async () => (await items()).length).toBe(2)
  await app.close()
})

test('the commit history opens from Source Control and follows new commits', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const { app, page } = await launch(dir)
  await ready(page)
  await page.keyboard.press('Control+Shift+G')
  await page.getByRole('button', { name: 'Commit history' }).click()
  const feed = page.getByRole('feed', { name: 'Commits' })
  await expect(feed.getByRole('article')).toHaveCount(1)
  writeFileSync(join(dir, 'a.txt'), 'y')
  execFileSync('git', ['commit', '-qam', 'Second one', '-m', 'With a reason.'], { cwd: dir })
  await expect(feed.getByRole('article')).toHaveCount(2)
  await feed.getByRole('button', { name: /Second one/ }).click()
  await expect(feed.getByText('With a reason.')).toBeVisible()
  await app.close()
})

test('the path above the editor opens the files beside this one', async () => {
  const { app, page } = await launch(tempRepo({ 'src/one.ts': '1', 'src/two.ts': '2' }))
  await page.getByRole('treeitem', { name: 'src' }).click()
  await page.getByRole('treeitem', { name: 'one.ts' }).click()
  const path = page.getByRole('navigation', { name: 'File path' })
  await path.getByRole('button', { name: /one\.ts/ }).click()
  await page.getByRole('menuitem', { name: 'two.ts' }).click()
  await expect(page.getByRole('tab', { name: 'two.ts', selected: true })).toBeVisible()
  await app.close()
})

test('the tour can be walked through and closed', async () => {
  const { app, page } = await launch(tempRepo({ 'a.ts': '1' }))
  await page.getByRole('treeitem', { name: 'a.ts' }).click()
  await run(page, 'Help: Take the Tour')
  const tour = page.getByRole('dialog')
  await expect(tour).toContainText('Go anywhere')
  for (const title of ['Your folder', 'What you work on', 'The AI, notes and TODO', 'What you missed']) {
    await tour.getByRole('button', { name: 'Next' }).click()
    await expect(tour).toContainText(title)
  }
  await page.keyboard.press('Escape')
  await expect(tour).toBeHidden()
  await app.close()
})

test('the folder menu goes to a recent folder', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const [one, two] = [tempRepo({ 'one.txt': 'x' }), tempRepo({ 'two.txt': 'x' })]
  await (await launch(one, profile)).app.close()
  const { app, page } = await launch(two, profile)
  await expect(page.getByRole('treeitem', { name: 'two.txt' })).toBeVisible()
  await page.getByRole('button', { name: /^Folder/ }).click()
  await page.getByText(basename(one), { exact: true }).click()
  await expect(async () => {
    const shown = await Promise.all(app.windows().map((w) => w.getByRole('treeitem', { name: 'one.txt' }).count()))
    expect(shown).toContain(1)
  }).toPass()
  await app.close()
})

/** A profile that has opened these folders, the last one most recently. */
const profileWith = (...folders: string[]) => {
  const profile = quietProfile()
  writeFileSync(join(profile, 'state.json'), JSON.stringify({ recent: folders.toReversed() }))
  return profile
}
const recentIn = (profile: string) => JSON.parse(readFileSync(join(profile, 'state.json'), 'utf8')).recent as string[]

test('a recent folder has a menu to open, copy or remove it', async () => {
  const [one, two, open] = [tempRepo({ 'one.txt': 'x' }), tempRepo({ 'two.txt': 'x' }), tempRepo({ 'c.txt': 'x' })]
  const gone = join(tmpdir(), 'meicode-is-not-here')
  const profile = profileWith(gone, one, two)
  const { app, page } = await launch(open, profile)
  await ready(page)
  await page.getByRole('button', { name: /^Folder/ }).click()
  const row = (folder: string) => page.getByRole('menuitemradio', { name: basename(folder) })
  await row(one).click({ button: 'right' })
  // Whatever is really on the clipboard stays there.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => void (document.body.dataset['copied'] = text)
  })
  await page.getByRole('menuitem', { name: 'Copy Path' }).click()
  await expect.poll(() => page.evaluate(() => document.body.dataset['copied'])).toBe(one)

  await row(one).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove from Recent Folders' }).click()
  await expect(row(one)).toHaveCount(0)
  await expect(row(two)).toBeVisible()
  expect(recentIn(profile)).toEqual([open, two, gone])
  // The open folder stays.
  await row(open).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Remove from Recent Folders' })).toBeDisabled()
  for (const left of [1, 0]) {
    await page.keyboard.press('Escape')
    await expect(page.locator('[role=menu]')).toHaveCount(left)
  }
  await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click()
  await page.getByRole('menuitem', { name: 'Open Recent' }).click()
  await expect(page.getByRole('menuitem', { name: two })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: one })).toHaveCount(0)
  await app.close()
})

test("removing a recent folder takes its column off the TODO board, and opening it brings the TODOs back", async () => {
  const [one, open] = [tempRepo({ 'one.txt': 'x' }), tempRepo({ 'c.txt': 'x' })]
  const profile = profileWith(one)
  const first = await launch(one, profile)
  await ready(first.page)
  await first.page.evaluate(async () => {
    await window.meicode.notes.add('todo', 'ship it')
    await window.meicode.notes.add('note', 'Ideas')
  })
  await first.app.close()

  const { app, page } = await launch(open, profile)
  await ready(page)
  await run(page, 'View: TODO Board')
  const board = page.getByTestId('editors')
  await expect(board.getByText('ship it')).toBeVisible()
  await expect(board.getByText(basename(one))).toBeVisible()
  await page.getByRole('button', { name: /^Folder/ }).click()
  await page.getByRole('menuitemradio', { name: basename(one) }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove from Recent Folders' }).click()
  await expect(page.getByText('Its open TODO is hidden until you open the folder again.')).toBeVisible()
  await expect(page.getByText('ship it')).toHaveCount(0)
  await expect(board.getByText(basename(one))).toHaveCount(0)
  // Nothing is deleted.
  expect((await page.evaluate(() => window.meicode.notes.list())).items.map((i) => i.text)).toEqual(['ship it', 'Ideas'])
  await app.close()

  const again = await launch(one, profile)
  await ready(again.page)
  await expect.poll(async () => (await again.page.evaluate(() => window.meicode.notes.list())).repos.filter((r) => !r.hidden).map((r) => r.name)).toContain(basename(one))
})

test('the welcome page has the same menu, and opens a folder in a new window', async () => {
  const one = tempRepo({ 'one.txt': 'x' })
  const profile = profileWith(tempRepo({ 'two.txt': 'x' }), one)
  const { app, page } = await launch(undefined, profile)
  const row = page.getByRole('button', { name: one })
  await row.click({ button: 'right' })
  const opened = app.waitForEvent('window')
  await page.getByRole('menuitem', { name: 'Open in New Window' }).click()
  await expect((await opened).getByRole('treeitem', { name: 'one.txt' })).toBeVisible()
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove from Recent Folders' }).click()
  await expect(row).toHaveCount(0)
  expect(recentIn(profile)).toHaveLength(1)
  const forget = page.evaluate(() => window.meicode.workspace.forget('C:/Windows').then(() => 'done', (e: Error) => e.message))
  expect(await forget).toContain('not a recent folder')
  await app.close()
})

test('a dialog grows out of the place that opened it, and stands still with reduced motion', async () => {
  const { app, page } = await launch(tempRepo({ 'a.ts': '1' }))
  await page.getByRole('treeitem', { name: 'a.ts' }).click({ button: 'right' })
  const item = page.getByRole('menuitem', { name: 'Delete' })
  await page.evaluate(() => addEventListener('pointerdown', (e) => Object.assign(window, { pressed: [e.clientX, e.clientY] }), true))
  await item.click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  /** Where the dialog grows from, as a point in the window. */
  const origin = await dialog.evaluate((el: HTMLElement) => {
    const [x, y] = getComputedStyle(el).transformOrigin.split(' ').map(parseFloat)
    return [innerWidth / 2 - el.offsetWidth / 2 + x!, innerHeight / 2 - el.offsetHeight / 2 + y!]
  })
  const pressed = await page.evaluate(() => (window as unknown as { pressed: number[] }).pressed)
  expect(Math.abs(origin[0]! - pressed[0]!)).toBeLessThan(2)
  expect(Math.abs(origin[1]! - pressed[1]!)).toBeLessThan(2)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('treeitem', { name: 'a.ts' }).click({ button: 'right' })
  await item.click()
  expect(await dialog.evaluate((el) => getComputedStyle(el).transform)).toBe('none')
  await app.close()
})

const mediaRepo = () => {
  const dir = tempRepo({ 'a.ts': 'one\ntwo\nthree\n', 'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><circle cx="10" cy="10" r="8"/></svg>', 'broken.png': 'not a picture' })
  for (const name of ['photo.png', 'clip.mp4']) copyFileSync(join(import.meta.dirname, 'media', name), join(dir, name))
  return dir
}

test('the logo is in the title bar, the empty editor and About; the license is shown', async () => {
  const { app, page } = await launch(tempRepo({ 'a.ts': '1' }))
  // Also fails if the page may not load them.
  const width = (img: Locator) => expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await width(page.locator('.workbench > header img'))
  await width(page.getByRole('img', { name: 'Meicode', exact: true }))
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Help' }).click()
  await page.getByRole('menuitem', { name: 'About' }).click()
  await width(page.locator('.markdown-preview img'))
  await expect(page.getByRole('img', { name: 'Meicode', exact: true })).toHaveCount(0)
  // A menu that is still fading out closes the one opened in its place.
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Help' }).click()
  await page.getByRole('menuitem', { name: 'View License' }).click()
  await expect(page.locator('.markdown-preview')).toContainText('Permission is hereby granted, free of charge')
  await app.close()
})

test('resting on an image or a video in the file tree shows it, and nothing else does', async () => {
  const dir = mediaRepo()
  mkdirSync(join(dir, 'folder.png'))
  writeFileSync(join(dir, 'broken.png'), 'no picture')
  writeFileSync(join(dir, 'a.ts'), '1')
  const { app, page } = await launch(dir)
  const row = (name: string) => page.getByRole('treeitem', { name })
  const card = (name: string) => page.locator(`[data-peek-card="${name}"]`)
  const any = page.locator('[data-peek-card]')
  await row('photo.png').hover()
  await expect.poll(() => card('photo.png').locator('img').evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await row('clip.mp4').hover()
  const video = card('clip.mp4').locator('video')
  await expect.poll(() => video.evaluate((el) => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  expect(await video.evaluate((el) => (el as HTMLVideoElement).muted)).toBe(true)
  await row('broken.png').hover()
  await expect(card('broken.png')).toContainText('No preview')
  for (const name of ['a.ts', 'folder.png']) {
    await row(name).hover()
    await expect(any).toHaveCount(0)
    await page.waitForTimeout(500) // longer than the card waits
    await expect(any).toHaveCount(0)
  }

  // It gets out of the way of a menu, of a new name and of an opened file.
  await row('photo.png').hover()
  await expect(any).toHaveCount(1)
  await row('photo.png').click({ button: 'right' })
  await expect(any).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await expect(page.getByRole('tree').getByRole('textbox')).toBeFocused()
  await expect(any).toHaveCount(0)
  await page.keyboard.press('Escape')
  await row('clip.mp4').hover()
  await expect(any).toHaveCount(1)
  await row('clip.mp4').click()
  await expect(any).toHaveCount(0)
  // The keyboard shows it as well.
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  await expect(card('clip.mp4')).toHaveCount(1)
  await app.close()
})

test('an image opens as a picture, grows to look closer, and follows its file', async () => {
  const dir = mediaRepo()
  const { app, page } = await launch(dir)
  await page.getByRole('treeitem', { name: 'a.ts' }).dblclick()
  await group(page).locator('.view-line').first().click()
  await page.keyboard.press('Control+End')
  await expect(page.getByText('Ln 4, Col 1')).toBeVisible()

  await page.getByRole('treeitem', { name: 'photo.png' }).click()
  const picture = group(page).locator('.media img')
  const width = () => picture.evaluate((el) => (el as HTMLImageElement).naturalWidth)
  await expect.poll(width).toBe(640)
  const [box, around] = [(await picture.boundingBox())!, (await group(page).boundingBox())!]
  expect(box.width / box.height).toBeCloseTo(640 / 360, 1)
  expect(box.width).toBeLessThanOrEqual(around.width)

  // Pulled to its end it is 8 times as large, and what was in the middle still is.
  const zoom = group(page).getByRole('slider', { name: 'Zoom' })
  const pull = (await zoom.boundingBox())!
  await page.mouse.move(pull.x + 5, pull.y + 10)
  await page.mouse.down()
  await page.mouse.move(pull.x + pull.width + 50, pull.y + 10, { steps: 8 })
  await page.mouse.up()
  await expect(zoom).toHaveAttribute('aria-valuenow', '8')
  await expect.poll(async () => (await picture.boundingBox())!.width / box.width).toBeCloseTo(8, 1)
  const deep = (await picture.boundingBox())!
  const middle = (b: { x: number; width: number }) => b.x + b.width / 2
  expect(Math.abs(middle(deep) - middle(box))).toBeLessThan(12)
  await zoom.press('Home')
  await expect.poll(async () => (await picture.boundingBox())!.width / box.width).toBeCloseTo(1, 1)

  await group(page).getByRole('button', { name: 'Open photo.png' }).click()
  const large = page.getByRole('dialog', { name: 'photo.png' })
  await large.getByRole('button', { name: 'Zoom in' }).click()
  await expect(large.getByRole('slider', { name: 'Zoom' })).toHaveAttribute('aria-valuenow', '2.4')
  await large.getByRole('slider', { name: 'Zoom' }).press('End')
  await expect(large.getByRole('slider', { name: 'Zoom' })).toHaveAttribute('aria-valuenow', '8')
  await large.getByRole('button', { name: 'Zoom out' }).click()
  await expect(large.getByRole('slider', { name: 'Zoom' })).toHaveAttribute('aria-valuenow', '1')
  await page.keyboard.press('Escape')
  await expect(large).toHaveCount(0)

  writeFileSync(join(dir, 'photo.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  await expect.poll(width).toBe(1)
  rmSync(join(dir, 'photo.png'))
  await expect(page.getByText(/^Could not open this file/)).toBeVisible()

  await page.getByRole('treeitem', { name: 'broken.png' }).click()
  await expect(page.getByText(/It is damaged/)).toBeVisible()

  // The text is where it was left.
  await page.getByRole('tab', { name: 'a.ts' }).click()
  await group(page).locator('.view-lines').waitFor()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByText('Ln 3, Col 1')).toBeVisible()

  // An SVG is text first.
  await page.getByRole('treeitem', { name: 'logo.svg' }).click()
  await expect(group(page).locator('.view-lines')).toContainText('viewBox')
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect.poll(async () => (await picture.boundingBox())?.width).toBeGreaterThan(20)
  await app.close()
})

test('a video plays, and jumps to where its line is pressed', async () => {
  const { app, page } = await launch(mediaRepo())
  await page.getByRole('treeitem', { name: 'clip.mp4' }).click()
  const player = group(page).getByRole('group', { name: 'clip.mp4' })
  await player.getByRole('button', { name: 'Play', exact: true }).first().click()
  const video = player.locator('video').first()
  const time = () => video.evaluate((el) => (el as HTMLVideoElement).currentTime)
  await expect.poll(time).toBeGreaterThan(0.3)
  await page.keyboard.press('Space')
  await expect.poll(() => video.evaluate((el) => (el as HTMLVideoElement).paused)).toBe(true)
  const line = (await player.getByRole('slider', { name: 'Seek' }).boundingBox())!
  for (const share of [0.9, 0.2, 0.7]) {
    await page.mouse.click(line.x + line.width * share, line.y + line.height / 2)
    await expect.poll(time).toBeCloseTo(6 * share, 0)
  }

  const speed = () => video.evaluate((el) => (el as HTMLVideoElement).playbackRate)
  const button = player.getByRole('button', { name: /^Speed/ })
  const slider = player.getByRole('slider', { name: 'Speed' })
  await button.hover()
  await expect.poll(async () => (await slider.boundingBox())!.x + 110 < (await player.getByRole('button', { name: 'Full screen' }).boundingBox())!.x).toBe(true)
  // It slides open: a click only lands where it is meant to once it stands still.
  let last = ''
  await expect.poll(async () => last === (last = JSON.stringify(await slider.boundingBox())), { intervals: [100] }).toBe(true)
  const pace = (await slider.boundingBox())!
  await page.mouse.click(pace.x + pace.width - 1, pace.y + pace.height / 2)
  await expect.poll(speed).toBe(3)
  await page.mouse.click(pace.x + 1, pace.y + pace.height / 2)
  await expect.poll(speed).toBe(0.1)
  await slider.press('ArrowRight')
  await expect.poll(speed).toBe(0.2)
  await expect(button).toHaveText('0.2×')
  await button.click()
  await expect.poll(speed).toBe(1)
  await expect(player.getByRole('alert')).toHaveCount(0)
  await app.close()
})

test('the window gets no address for files outside its folder, or that are not media', async () => {
  const { app, page } = await launch(mediaRepo())
  const ask = (path: string) => page.evaluate((p) => window.meicode.fs.mediaUrl(p).then(() => 'given', (e: Error) => e.message), path)
  expect(await ask('photo.png')).toBe('given')
  expect(await ask('../x.png')).toContain('outside workspace')
  expect(await ask('a.ts')).toContain('not an image or a video')
  await app.close()
})
