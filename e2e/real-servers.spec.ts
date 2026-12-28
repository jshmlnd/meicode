// Needs the programs, so it runs only when MEICODE_LSP_BIN names their folder: the .bin of a node_modules that holds
// typescript, vscode-langservers-extracted, @tailwindcss/language-server, basedpyright, eslint, @eslint/js and tailwindcss.
import { mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect as baseExpect, type Page, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

const bin = process.env['MEICODE_LSP_BIN'] ?? ''
test.skip(!bin, 'MEICODE_LSP_BIN is not set')
test.setTimeout(240_000)
const expect = baseExpect.configure({ timeout: 60_000 })

const FILES = {
  '.gitignore': 'node_modules\n',
  'tsconfig.json': '{"compilerOptions":{"jsx":"react-jsx","strict":true,"module":"esnext","moduleResolution":"bundler"},"include":["src"]}',
  'package.json': '{"name":"p","type":"module"}',
  'src/math.ts': 'export function addition(a: number, b: number): number {\n  return a + b\n}\n',
  'src/app.ts': "import { addition } from './math'\nconst  total: string = addition(1, 2)\nexport { total }\n",
  'src/box.tsx': 'export const A = () => <div className="flex flex p-4">hi</div>\n',
  'src/lint.js': 'var unused = 1\nexport {}\n',
  'eslint.config.js': "import js from '@eslint/js'\nexport default [js.configs.recommended, { rules: { 'no-var': 'error' } }]\n",
  'app.css': '@import "tailwindcss";\n',
  'style.css': 'body { colr: red; color: blue }\n',
  'page.html': '<!doctype html>\n<html><body><div><p>hi</p></div></body></html>\n',
  'data.json': '{"a": 1,}\n',
  'code.py': 'import os\ndef greet(name: str) -> int:\n    return name\nos.path\n'
}

async function open(page: Page, path: string) {
  await page.keyboard.press('Control+p')
  await page.getByRole('combobox').fill(path)
  await page.getByRole('option', { name: path }).first().click()
  await expect(page.getByRole('tab', { name: path.slice(path.lastIndexOf('/') + 1), exact: true, selected: true })).toBeVisible()
  await page.waitForTimeout(500)
}
const text = (page: Page) => page.locator('.code-view:not([hidden]) .view-lines').first()
const problems = (page: Page) => page.getByRole('region', { name: 'Panel' })
async function go(page: Page, line: number, column: number) {
  await text(page).click()
  await page.keyboard.press('Control+Home')
  for (let i = 1; i < line; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Home')
  for (let i = 1; i < column; i++) await page.keyboard.press('ArrowRight')
}
async function complete(page: Page, line: number, typed: string, label: string) {
  await go(page, line, 1)
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type(typed)
  await page.keyboard.press('Control+Space')
  await expect(page.locator('.suggest-widget')).toContainText(label)
  await page.keyboard.press('Escape')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z')
}

test('every wired language, with its real server', async () => {
  const repo = tempRepo(FILES)
  symlinkSync(dirname(bin), join(repo, 'node_modules'), 'junction')
  const { page } = await launch(repo, mkdtempSync(join(tmpdir(), 'meicode-profile-')), { PATH: `${bin};${process.env['PATH']}` })
  await expect(page.getByRole('tree', { name: 'Files' })).toBeVisible()
  await page.evaluate(() => window.meicode.lsp.trust(true))
  await page.keyboard.press('Control+j')
  await page.getByRole('tab', { name: 'Problems' }).click()

  // TypeScript: problem, definition, completion with an import, format, outline.
  await open(page, 'src/app.ts')
  await expect(problems(page)).toContainText("Type 'number' is not assignable to type 'string'")
  await complete(page, 3, 'total.toUpp', 'toUpperCase')
  await page.keyboard.press('Shift+Alt+F')
  await expect(text(page)).toContainText('const total: string')
  await go(page, 2, 26)
  await page.keyboard.press('F12')
  await expect(page.getByRole('tab', { name: 'math.ts', selected: true })).toBeVisible()
  await expect(page.getByRole('contentinfo')).toContainText('Ln 1, Col 17')
  await page.getByRole('tab', { name: 'Outline' }).click()
  await expect(page.getByRole('tree', { name: 'Outline' })).toContainText('addition')
  await go(page, 1, 18)
  await page.keyboard.press('Shift+F12')
  await expect(page.getByRole('complementary', { name: 'Search' })).toContainText('references to addition')

  // ESLint, with a fix.
  await open(page, 'src/lint.js')
  await expect(problems(page)).toContainText('Unexpected var, use let or const instead.')
  await go(page, 1, 2)
  await page.keyboard.press('Control+.')
  await page.locator('.action-widget').getByText('Fix this no-var problem').click()
  await expect(text(page)).toContainText('let unused = 1')

  // Tailwind.
  await open(page, 'src/box.tsx')
  await expect(problems(page)).toContainText("'flex' applies the same CSS properties as 'flex'.")

  await open(page, 'style.css')
  await expect(problems(page)).toContainText("Unknown property: 'colr'")
  await page.keyboard.press('Shift+Alt+F')
  await expect(text(page)).toContainText('colr: red;')
  await complete(page, 1, 'backg', 'background')

  await open(page, 'data.json')
  await expect(problems(page)).toContainText('Trailing comma')

  await open(page, 'page.html')
  await expect(page.getByRole('tree', { name: 'Outline' })).toContainText('body')
  await page.keyboard.press('Shift+Alt+F')
  await expect(page.locator('.code-view:not([hidden]) .view-line')).not.toHaveCount(3)

  // Python.
  await open(page, 'code.py')
  await expect(problems(page)).toContainText('is not assignable to return type')
  await complete(page, 4, 'os.getc', 'getcwd')
  await go(page, 2, 6)
  await page.keyboard.press('F2')
  await page.locator('.rename-input').fill('welcome')
  await page.locator('.rename-input').press('Enter')
  await expect(text(page)).toContainText('def welcome')
})
