import { execFileSync } from 'node:child_process'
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
  await expect(page.getByRole('tree', { name: 'Files' })).toBeVisible()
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
  await command(page, 'Preferences: Open settings.json')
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

test('JSON, CSS and HTML work with nothing installed', async () => {
  const files = { 'a.json': '{"a": 1,}\n', 'b.css': 'body { colr: red }\n', 'c.html': '<script>\nlet x = ;\n</script>\n', 'd.html': '<script>\nconst y = document.title\n</script>\n' }
  const { page } = await start(files, servers({}, []))
  await page.keyboard.press('Control+`')
  await panel(page).getByRole('tab', { name: /^Problems/ }).click()
  for (const [file, shows, says] of [['a.json', '"a"', 'Trailing comma'], ['b.css', 'colr', "Unknown property: 'colr'"], ['c.html', 'let x', 'Expression expected']] as const) {
    await openFile(page, file, shows)
    await expect(panel(page)).toContainText(says)
  }
  await openFile(page, 'd.html', 'const y')
  await page.waitForTimeout(1500)
  await expect(panel(page).getByRole('tab', { name: 'Problems 3' })).toBeVisible()
  await expect(page.getByText('need a program')).toHaveCount(0)
})

const at = (line: number, from: number, to: number) => ({ start: { line, character: from }, end: { line, character: to } })
const command = async (page: Page, name: string) => {
  await page.keyboard.press('Control+Shift+P')
  await page.getByRole('combobox').fill(`>${name}`)
  await page.keyboard.press('Enter')
}
async function ready(page: Page, fake: ReturnType<typeof servers>) {
  await expect.poll(() => fake.heard('textDocument/didOpen').length).toBeGreaterThan(0)
  await page.waitForTimeout(300)
}
/** Puts the cursor there. */
async function go(page: Page, line: number, column: number) {
  await page.locator('.code-view:not([hidden]) .view-lines').first().click()
  await page.keyboard.press('Control+Home')
  for (let i = 1; i < line; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Home')
  for (let i = 1; i < column; i++) await page.keyboard.press('ArrowRight')
}
const shown = (page: Page) => page.locator('.code-view:not([hidden]) .view-lines').first()

test('completions, with the import that comes along', async () => {
  const fake = servers({
    capabilities: { completionProvider: { triggerCharacters: ['.'], resolveProvider: true } },
    'textDocument/completion': { isIncomplete: false, items: [{ label: 'addition', kind: 3, sortText: '0', data: 1 }, { label: 'additive', kind: 3 }] },
    'completionItem/resolve': { label: 'addition', kind: 3, detail: 'Add import from "./a"', additionalTextEdits: [{ range: at(0, 0, 0), newText: 'import { addition } from "./a"\n' }] }
  })
  const { page, repo } = await start({ 'b.ts': 'const x = 1\n\n' }, fake)
  await openFile(page, 'b.ts', 'const x')
  await ready(page, fake)
  await go(page, 2, 1)
  await page.keyboard.type('add')
  await expect(page.locator('.suggest-widget')).toContainText('addition')
  await expect(page.locator('.suggest-widget')).toContainText('Add import from')
  await page.keyboard.press('Enter')
  await expect(shown(page)).toContainText('import { addition } from "./a"')
  await page.keyboard.press('Control+s')
  await expect.poll(() => readFileSync(join(repo, 'b.ts'), 'utf8')).toBe('import { addition } from "./a"\nconst x = 1\naddition\n')
})

test('hover and signature', async () => {
  const fake = servers({
    capabilities: { hoverProvider: true, signatureHelpProvider: { triggerCharacters: ['('] } },
    'textDocument/hover': { contents: { kind: 'markdown', value: 'What **this** is <img src=x>' } },
    'textDocument/signatureHelp': { signatures: [{ label: 'add(a: number, b: number)', parameters: [{ label: [4, 13] }, { label: [15, 24] }] }], activeParameter: 0 }
  })
  const { page } = await start({ 'a.ts': 'const value = 1\n\n' }, fake)
  await openFile(page, 'a.ts', 'const value')
  await ready(page, fake)
  await page.locator('.view-line').first().getByText('value').hover()
  await expect(page.locator('.monaco-hover:visible').first()).toContainText('What this is')
  expect(await page.locator('.monaco-hover img').count()).toBe(0)
  await go(page, 2, 1)
  await page.keyboard.type('add(')
  await expect(page.locator('.parameter-hints-widget')).toContainText('add(a: number, b: number)')
})

test('going to a definition, here, elsewhere and outside', async () => {
  const fake = servers({ capabilities: { definitionProvider: true }, 'textDocument/definition': { uri: '$sub/b.ts', range: at(2, 6, 9) } })
  const { page } = await start({ 'a.ts': 'const a = 1\nconst z = a\n', 'sub/b.ts': '1\n2\nconst two = 2\n' }, fake)
  await openFile(page, 'a.ts', 'const a')
  await ready(page, fake)
  await go(page, 2, 11)
  await page.keyboard.press('F12')
  await expect(page.getByRole('tab', { name: 'b.ts', selected: true })).toBeVisible()
  await expect(page.getByRole('contentinfo')).toContainText('Ln 3, Col 7')
  await openFile(page, 'a.ts', 'const a')
  fake.set({ capabilities: {}, 'textDocument/definition': [{ uri: '$a.ts', range: at(0, 6, 7) }] })
  await go(page, 2, 11)
  await page.keyboard.press('F12')
  await expect(page.getByRole('contentinfo')).toContainText('Ln 1, Col 7')
  fake.set({ capabilities: {}, 'textDocument/definition': { uri: 'bundled:///libs/lib.d.ts', range: at(0, 0, 1) } })
  await go(page, 2, 11)
  await page.keyboard.press('F12')
  await expect(page.getByText('This is outside the opened folder.')).toBeVisible()
})

test('references are listed in Search', async () => {
  const fake = servers({
    capabilities: { referencesProvider: true },
    'textDocument/references': [{ uri: '$b.ts', range: at(1, 4, 5) }, { uri: '$a.ts', range: at(0, 6, 7) }, { uri: 'file:///Z:/x.ts', range: at(0, 0, 1) }]
  })
  const { page } = await start({ 'a.ts': 'const a = 1\n', 'b.ts': 'import\nuse(a)\n' }, fake)
  await openFile(page, 'a.ts', 'const a')
  await ready(page, fake)
  await go(page, 1, 7)
  await page.keyboard.press('Shift+F12')
  await expect(page.getByRole('complementary', { name: 'Search' })).toContainText('2 references to a, and 1 outside the opened folder')
  await page.getByRole('button', { name: 'use(a)' }).click()
  await expect(page.getByRole('tab', { name: 'b.ts', selected: true })).toBeVisible()
  await expect(page.getByRole('contentinfo')).toContainText('Ln 2, Col 5')
})

test('renaming changes open files unsaved and the others on disk', async () => {
  const fake = servers({
    capabilities: { renameProvider: { prepareProvider: true } },
    'textDocument/prepareRename': { range: at(0, 6, 7), placeholder: 'a' },
    'textDocument/rename': { changes: { X: [] } }
  })
  const { page, repo } = await start({ 'a.ts': 'const a = 1\n', 'b.ts': 'use(a)\r\n' }, fake)
  await openFile(page, 'a.ts', 'const a')
  await ready(page, fake)
  fake.set({
    'textDocument/prepareRename': { range: at(0, 6, 7), placeholder: 'a' },
    'textDocument/rename': {
      documentChanges: [
        { textDocument: { uri: '$a.ts', version: null }, edits: [{ range: at(0, 6, 7), newText: 'sum' }] },
        { textDocument: { uri: '$b.ts', version: null }, edits: [{ range: at(0, 4, 5), newText: 'sum' }] }
      ]
    }
  })
  await go(page, 1, 7)
  await page.keyboard.press('F2')
  await page.locator('.rename-input').fill('sum')
  await page.locator('.rename-input').press('Enter')
  await expect(shown(page)).toContainText('const sum = 1')
  await expect(page.getByText('Changed 2 files. 1 that was not open is saved.')).toBeVisible()
  expect(readFileSync(join(repo, 'b.ts'), 'utf8')).toBe('use(sum)\r\n')
  expect(readFileSync(join(repo, 'a.ts'), 'utf8')).toBe('const a = 1\n')
  await page.keyboard.press('Control+z')
  await expect(shown(page)).toContainText('const a = 1')
})

test('a fix is applied by the server, or dropped after more typing', async () => {
  const fix = { title: 'Fix it', kind: 'quickfix', command: { title: 'Fix it', command: 'fix.it', arguments: [] } }
  const script = (version: number) => ({
    capabilities: { codeActionProvider: true, executeCommandProvider: { commands: ['fix.it'] } },
    'textDocument/codeAction': [fix],
    applyEdit: { documentChanges: [{ textDocument: { uri: '$a.ts', version }, edits: [{ range: at(0, 0, 3), newText: 'GOOD' }] }] }
  })
  const fake = servers(script(1))
  const { page } = await start({ 'a.ts': 'BAD one\n' }, fake)
  await openFile(page, 'a.ts', 'BAD')
  await ready(page, fake)
  await expect(page.locator('.squiggly-error')).toBeVisible()
  const fixIt = async () => {
    await go(page, 1, 2)
    await page.keyboard.press('Control+.')
    await page.locator('.action-widget').getByText('Fix it').click()
  }
  await fixIt()
  await expect(shown(page)).toContainText('GOOD one')
  expect(fake.heard('textDocument/codeAction').some((m) => m.params.context.diagnostics[0]?.message === 'BAD is not good')).toBe(true)
  // The server still speaks of version 1.
  await fixIt()
  await expect(page.getByText('The file changed meanwhile. Try again.')).toBeVisible()
  await expect(shown(page)).toContainText('GOOD one')
})

const panel = (page: Page) => page.getByRole('region', { name: 'Panel' })

test('problems are listed by file, and lead there', async () => {
  const fake = servers()
  const { page } = await start({ 'a.ts': 'ok\n  BAD one\nHMM two\n', 'sub/b.ts': 'BAD three\n' }, fake)
  await openFile(page, 'a.ts', 'BAD one')
  await page.getByRole('contentinfo').getByRole('button', { name: '1 error, 1 warning' }).click()
  await expect(panel(page).getByRole('tab', { name: 'Problems 2' })).toBeVisible()
  await expect(panel(page)).toContainText('a.ts')
  await panel(page).getByRole('button', { name: /HMM is not good/ }).click()
  await expect(page.getByRole('contentinfo')).toContainText('Ln 3, Col 1')
  await panel(page).getByRole('button', { name: /BAD is not good/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('contentinfo')).toContainText('Ln 2, Col 3')
  // Pushed problems are the server's to take back, also after the file is closed.
  await page.locator('.code-view:not([hidden]) .view-lines').first().click()
  await page.keyboard.press('Control+w')
  await expect(page.getByRole('tab', { name: 'a.ts', exact: true })).toHaveCount(0)
  await expect(panel(page).getByRole('tab', { name: 'Problems 2' })).toBeVisible()
  await openFile(page, 'a.ts', 'BAD one')
  await go(page, 2, 3)
  await page.keyboard.press('Delete')
  await page.keyboard.press('Delete')
  await expect(panel(page).getByRole('tab', { name: 'Problems 1' })).toBeVisible()
  await languages(page).click()
  await expect(languages(page)).toHaveText('Languages off')
  await expect(panel(page)).toContainText('No problems')
  await expect(page.locator('.squiggly-warning')).toHaveCount(0)
})

test('problems that are asked for go with the file', async () => {
  const fake = servers({ capabilities: { diagnosticProvider: { identifier: 'x', interFileDependencies: false, workspaceDiagnostics: false } } })
  const { page } = await start({ 'a.ts': 'BAD one\n' }, fake)
  await openFile(page, 'a.ts', 'BAD one')
  await expect(page.getByRole('contentinfo').getByRole('button', { name: '1 error, 0 warnings' })).toBeVisible()
  await page.locator('.code-view:not([hidden]) .view-lines').first().click()
  await page.keyboard.press('Control+w')
  await expect(page.getByRole('contentinfo').getByRole('button', { name: '0 errors, 0 warnings' })).toBeVisible()
})

test('the outline follows the active file', async () => {
  const symbol = (name: string, kind: number, line: number, children: object[] = []) => ({
    name, kind, range: at(line, 0, 9), selectionRange: at(line, 6, 9), children
  })
  const fake = servers({
    capabilities: { documentSymbolProvider: true },
    'textDocument/documentSymbol': [symbol('Box', 5, 0, [symbol('width', 7, 1), symbol('grow', 6, 2)]), symbol('last', 12, 3)]
  })
  const { page } = await start({ 'a.ts': 'class Box {\n  width = 1\n  grow() {}\n}\n', 'b.md': '# b\n' }, fake)
  const bar = page.getByRole('complementary', { name: 'AI, Notes and TODO' })
  await openFile(page, 'a.ts', 'class Box')
  await ready(page, fake)
  await command(page, 'View: Show Outline')
  const items = bar.getByRole('tree', { name: 'Outline' }).getByRole('treeitem')
  await expect(bar.getByRole('tree', { name: 'Outline' })).toContainText('grow')
  await expect(items).toHaveCount(4)
  await bar.getByText('grow', { exact: true }).click()
  await expect(page.getByRole('contentinfo')).toContainText('Ln 3, Col 7')
  await bar.getByText('last', { exact: true }).click()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('contentinfo')).toContainText('Ln 2, Col 7')
  await bar.getByText('Box', { exact: true }).click()
  await expect(items).toHaveCount(2)

  await openFile(page, 'b.md', 'b')
  await expect(bar).toContainText('No outline for this file.')
  await openFile(page, 'a.ts', 'class Box')
  await expect(items).toHaveCount(2)

  fake.set({ capabilities: {}, 'textDocument/documentSymbol': [symbol('renamed', 12, 0)] })
  await go(page, 1, 1)
  await page.keyboard.type('x')
  await expect(items).toHaveText(['renamed'])
})

const STUB = `
let text = ''
process.stdin.on('data', (d) => (text += d)).on('end', () => {
  if (text.includes('WRONG')) { console.error('wrong at (1:1)'); process.exit(2) }
  require('node:fs').writeFileSync('prettier-ran.txt', 'x')
  process.stdout.write(text.replaceAll('  ', ' '))
})
`
const prettier = { 'stub.cjs': STUB, '.prettierrc': '{}', 'node_modules/.bin/prettier.cmd': '@node "%~dp0..\\..\\stub.cjs" %*\r\n' }

test('formatting with the server', async () => {
  const fake = servers({
    capabilities: { documentFormattingProvider: true }, 'textDocument/formatting': [{ range: at(1, 1, 3), newText: ' ' }]
  })
  const { page, repo } = await start({ 'a.ts': 'one\nb  = 2\nthree\n' }, fake)
  await openFile(page, 'a.ts', 'three')
  await ready(page, fake)
  await go(page, 3, 4)
  await page.keyboard.press('Shift+Alt+F')
  await expect(shown(page)).toContainText('b = 2')
  await expect(page.getByRole('contentinfo')).toContainText('Ln 3, Col 4')
  await page.keyboard.press('Control+z')
  await expect(shown(page)).toContainText('b  = 2')
  expect(readFileSync(join(repo, 'a.ts'), 'utf8')).toBe('one\nb  = 2\nthree\n')
})

test("formatting with the repo's Prettier, also when saving", async () => {
  const fake = servers({ capabilities: { documentFormattingProvider: true }, 'textDocument/formatting': [{ range: at(0, 0, 0), newText: 'SERVER' }] })
  const { page, repo, profile } = await start({ 'a.ts': 'a  = 1\n', ...prettier }, fake)
  await openFile(page, 'a.ts', 'a  = 1')
  await ready(page, fake)
  await go(page, 1, 1)
  await page.keyboard.press('Shift+Alt+F')
  await expect(shown(page)).toContainText('a = 1')
  writeFileSync(join(profile, 'settings.json'), '{"editor.formatOnSave": true}')
  await page.waitForTimeout(1500)
  await page.keyboard.press('Control+End')
  await page.keyboard.type('b  =  2')
  await page.keyboard.press('Control+s')
  await expect.poll(() => readFileSync(join(repo, 'a.ts'), 'utf8')).toBe('a = 1\nb = 2')
  await page.keyboard.type(' WRONG  x')
  await page.keyboard.press('Control+s')
  await expect(page.getByText('wrong at (1:1)')).toBeVisible()
  await expect.poll(() => readFileSync(join(repo, 'a.ts'), 'utf8')).toBe('a = 1\nb = 2 WRONG  x')
})

test('without trust nothing of the repo formats', async () => {
  const fake = servers()
  const { app, page, repo } = await start({ 'a.ts': 'a  = 1\n', ...prettier }, fake, false)
  await answerDialogs(app, 1)
  await openFile(page, 'a.ts', 'a  = 1')
  await go(page, 1, 1)
  await page.keyboard.press('Shift+Alt+F')
  await expect(page.getByText('No formatter for this file.')).toBeVisible()
  expect(existsSync(join(repo, 'prettier-ran.txt'))).toBe(false)
})

test('of several definitions, the first is gone to', async () => {
  const fake = servers({
    capabilities: { definitionProvider: true },
    'textDocument/definition': [{ uri: '$b.ts', range: at(1, 6, 9) }, { uri: '$b.ts', range: at(2, 6, 9) }]
  })
  const { page } = await start({ 'a.ts': 'const a = 1\n', 'b.ts': '1\nconst one = 1\nconst two = 2\n' }, fake)
  await openFile(page, 'a.ts', 'const a')
  await ready(page, fake)
  await go(page, 1, 7)
  await page.keyboard.press('F12')
  await expect(page.getByRole('tab', { name: 'b.ts', selected: true })).toBeVisible()
  await expect(page.getByRole('contentinfo')).toContainText('Ln 2, Col 7')
})

test('a folder that claims to be a trusted one is asked about', async () => {
  const fake = servers()
  const planted = '@echo ran> "%~dp0..\\..\\ran.txt"\r\n'
  const { repo, profile, app } = await start({ 'a.ts': 'const a = 1\n' }, fake)
  await app.close()
  const hostile = tempRepo({ 'a.ts': 'const a = 1\n', 'node_modules/.bin/tsc.cmd': planted, 'node_modules/typescript/package.json': '{"version":"7.0.0"}' })
  execFileSync('git', ['config', 'core.worktree', repo], { cwd: hostile })
  const second = await launch(hostile, profile, fake.env)
  const said = await answerDialogs(second.app, 1)
  await openFile(second.page, 'a.ts', 'const a')
  await expect(languages(second.page)).toHaveText('Languages off')
  expect([(await said()).length, existsSync(join(hostile, 'ran.txt'))]).toEqual([1, false])
})

test('a server that answers nonsense does not take the window down', async () => {
  const fake = servers({ capabilities: { documentSymbolProvider: true, diagnosticProvider: { identifier: 'x', interFileDependencies: false, workspaceDiagnostics: false } }, 'textDocument/documentSymbol': [null, { name: {} }], nonsense: [null, { message: 'x' }, { message: {}, range: 5 }] })
  const { page } = await start({ 'a.ts': 'BAD\n' }, fake)
  await command(page, 'View: Show Outline')
  await openFile(page, 'a.ts', 'BAD')
  await ready(page, fake)
  await expect.poll(() => fake.heard('textDocument/diagnostic').length).toBeGreaterThan(0)
  await page.waitForTimeout(500)
  await expect(page.getByRole('contentinfo').getByRole('button', { name: '0 errors, 0 warnings' })).toBeVisible()
})
