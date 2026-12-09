import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect as baseExpect, type Page, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

// The real adapters, from where they are: dapDebugServer.js, and the folder that holds the debugpy package.
const JSDEBUG = process.env['MEICODE_JSDEBUG']
const DEBUGPY = process.env['MEICODE_DEBUGPY']
test.skip(!JSDEBUG || !DEBUGPY, 'set MEICODE_JSDEBUG and MEICODE_DEBUGPY')
test.setTimeout(100_000)
const expect = baseExpect.configure({ timeout: 30_000 })

const js = (name: string, program: string, extra: object = {}) => ({ name, type: 'node', request: 'launch', program: `\${workspaceFolder}/${program}`, ...extra })
const py = (name: string, program: string, extra: object = {}) => ({ name, type: 'debugpy', request: 'launch', program: `\${workspaceFolder}/${program}`, console: 'internalConsole', ...extra })

const FILES = {
  'a.js': 'let total = 0\nfor (let i = 0; i < 5; i++) {\n  total += i\n}\nconsole.log("total " + total)\n',
  'a.ts': 'let total: number = 0\nfor (let i: number = 0; i < 5; i++) {\n  total += i\n}\nconsole.log("total " + total)\n',
  'a.py': 'total = 0\nfor i in range(5):\n    total += i\nprint("total", total)\n',
  'throw.js': 'const x = 1\nthrow new Error("kaboom " + x)\n',
  'throw.py': 'x = 1\nraise ValueError("kaboom %s" % x)\n',
  'ask.js': 'process.stdout.write("name? ")\nprocess.stdin.once("data", (d) => {\n  console.log("hello " + String(d).trim())\n  process.exit()\n})\n',
  'ask.py': 'print("hello " + input("name? "))\n',
  'main.js': 'const { Worker } = require("node:worker_threads")\nnew Worker(__dirname + "/w.js").on("exit", () => console.log("worker done"))\n',
  'w.js': 'const n = 42\nconsole.log("in worker " + n)\n',
  'loop.js': 'setInterval(() => {}, 1000)\n',
  'loop.py': 'import time\nwhile True:\n    time.sleep(1)\n',
  '.vscode/launch.json': JSON.stringify({
    configurations: [
      js('js', 'a.js'), js('ts', 'a.ts'), py('py', 'a.py'), js('throw js', 'throw.js'), py('throw py', 'throw.py'),
      js('ask js', 'ask.js', { console: 'integratedTerminal' }), py('ask py', 'ask.py', { console: 'integratedTerminal' }),
      js('worker', 'main.js'), js('loop js', 'loop.js'), py('loop py', 'loop.py')
    ]
  })
}

/** Processes that came from this test: they name its folder or an adapter. */
function ours(repo: string): string[] {
  const script = `Get-CimInstance Win32_Process -Filter "Name='node.exe' or Name='python.exe'" | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`
  return execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: true })
    .split(/\r?\n/)
    .filter((line) => line.includes(basename(repo)) || line.includes('meicode-dap-') || line.includes('debugpy'))
}

const view = (page: Page) => page.getByRole('complementary', { name: 'Run and Debug' })
const bar = (page: Page) => view(page).getByRole('toolbar', { name: 'Debugger' })
const group = (page: Page, name: string) => view(page).getByRole('group', { name })
const output = (page: Page) => page.getByRole('log', { name: 'Debug Console' })
const terminal = (page: Page) => page.locator('.terminal-host:not([hidden])')

async function run(page: Page, name: string) {
  await expect(bar(page)).toHaveCount(0)
  await view(page).getByRole('combobox', { name: 'Configuration' }).selectOption(name)
  // The panel may still be closed.
  const tab = page.getByRole('tab', { name: 'Debug Console' })
  if (await tab.count()) {
    await tab.dispatchEvent('click')
    await page.getByRole('button', { name: 'Clear', exact: true }).dispatchEvent('click')
  }
  await view(page).getByRole('button', { name: 'Start' }).click()
}

const stoppedAt = async (page: Page, place: string) => {
  await expect(bar(page).getByRole('button', { name: 'Continue' })).toBeEnabled()
  await expect(group(page, 'Call Stack')).toContainText(place)
}

async function evaluate(page: Page, expression: string) {
  await page.getByRole('tab', { name: 'Debug Console' }).click()
  const input = page.getByRole('textbox', { name: 'Evaluate' })
  await input.fill(expression)
  await input.press('Enter')
}

test('real js-debug and debugpy', async () => {
  const repo = tempRepo(FILES)
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ 'debug.jsDebugPath': JSDEBUG }))
  const before = ours(repo)
  const { app, page } = await launch(repo, profile, { PYTHONPATH: DEBUGPY! })
  await expect(page.getByRole('treeitem').first()).toBeVisible()
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({ response: 0 })) as never
  })
  const point = (path: string, line: number, extra: object = {}) => ({ path, line, enabled: true, ...extra })
  await page.evaluate(
    async (list) => {
      const root = await window.meicode.lsp.root()
      localStorage.setItem(`meicode.breakpoints:${root.toLowerCase()}`, JSON.stringify({ list, exceptions: {} }))
    },
    [
      point('a.js', 3, { condition: 'i === 3' }), point('a.js', 5, { logMessage: 'sum is {total}' }),
      point('a.ts', 3, { condition: 'i === 3' }), point('a.py', 3, { condition: 'i == 3' }), point('a.py', 4, { logMessage: 'sum is {total}' }),
      point('w.js', 2)
    ]
  )
  await page.reload()
  await expect(page.getByRole('treeitem').first()).toBeVisible()
  await page.keyboard.press('Control+Shift+D')

  for (const [name, file, next] of [['js', 'a.js', 2], ['ts', 'a.ts', 2], ['py', 'a.py', 2]] as const) {
    await run(page, name)
    await stoppedAt(page, `${file}:3`)
    await expect(group(page, 'Variables')).toContainText('i: 3')
    await evaluate(page, 'total * 100')
    await expect(output(page)).toContainText('300')
    await bar(page).getByRole('button', { name: 'Step Over' }).click()
    await stoppedAt(page, `${file}:${next}`)
    await bar(page).getByRole('button', { name: 'Continue' }).click()
    await expect(bar(page)).toHaveCount(0)
    await expect(output(page)).toContainText('total 10')
    if (name !== 'ts') await expect(output(page)).toContainText('sum is 10')
  }

  // An uncaught exception. js-debug leaves the box off, so it is ticked during a first run.
  await run(page, 'loop js')
  // The last adapter's boxes stay until this one has told its own.
  await expect(group(page, 'Breakpoints').getByRole('checkbox', { name: 'Caught Exceptions', exact: true })).toBeVisible()
  await group(page, 'Breakpoints').getByRole('checkbox', { name: 'Uncaught Exceptions', exact: true }).check()
  await bar(page).getByRole('button', { name: 'Stop' }).click()
  for (const [name, file] of [['throw js', 'throw.js'], ['throw py', 'throw.py']] as const) {
    await run(page, name)
    await stoppedAt(page, `${file}:2`)
    await bar(page).getByRole('button', { name: 'Continue' }).click()
    await expect(bar(page)).toHaveCount(0)
    await expect(output(page)).toContainText('kaboom 1')
  }

  for (const name of ['ask js', 'ask py']) {
    await run(page, name)
    await expect(page.getByRole('tab', { name: 'Debug', exact: true, selected: true })).toBeVisible()
    await expect(terminal(page).locator('.xterm-rows')).toContainText('name?')
    await terminal(page).click()
    await page.keyboard.type('meicode\n')
    await expect(terminal(page).locator('.xterm-rows')).toContainText('hello meicode')
    await expect(bar(page)).toHaveCount(0)
  }

  await run(page, 'worker')
  await stoppedAt(page, 'w.js:2')
  await expect(group(page, 'Variables')).toContainText('n: 42')
  await bar(page).getByRole('button', { name: 'Continue' }).click()
  await expect(bar(page)).toHaveCount(0)
  await expect(output(page)).toContainText('worker done')

  // Stop leaves nothing running.
  for (const name of ['loop js', 'loop py']) {
    await run(page, name)
    await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeEnabled()
    await expect.poll(() => ours(repo).length).toBeGreaterThan(before.length)
    await bar(page).getByRole('button', { name: 'Stop' }).click()
    await expect.poll(() => ours(repo)).toEqual(before)
  }

  // Neither does closing the window.
  await run(page, 'loop py')
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeEnabled()
  await app.close()
  await expect.poll(() => ours(repo)).toEqual(before)
})
