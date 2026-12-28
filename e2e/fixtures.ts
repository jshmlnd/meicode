import { type ChildProcess, execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { _electron, test, type ElectronApplication, type Page } from '@playwright/test'

const running: ChildProcess[] = []
// A failed test must not leave its window on top of the next one.
test.afterEach(() => {
  for (const child of running.splice(0)) {
    if (process.platform !== 'win32') child.kill()
    // Playwright starts Electron through a shell there. Ending only that leaves every window open until the last test.
    else if (child.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
  }
})

/** A profile that does not look for updates at start, for tests that count what is asked of the network. */
export function quietProfile(): string {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  writeFileSync(join(profile, 'settings.json'), '{"updates.checkAtStart": false}')
  return profile
}

/** A given profile is reused; otherwise the run gets its own. */
export async function launch(folder?: string, profile?: string, env?: Record<string, string>): Promise<{ app: ElectronApplication; page: Page }> {
  // A throwaway profile keeps test runs out of the real settings and recent folders.
  profile ??= mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const app = await _electron.launch({
    // MEICODE_EXE runs the tests against a packaged build.
    executablePath: process.env['MEICODE_EXE'],
    // Meicode looks for updates when it starts. No test may ask the real GitHub.
    args: [...(process.env['MEICODE_EXE'] ? [] : ['.']), `--user-data-dir=${profile}`, '--host-resolver-rules=MAP api.github.com ~NOTFOUND', ...(folder ? ['--folder', folder] : [])],
    env: { ...(process.env as Record<string, string>), MEICODE_E2E: '1', ...env }
  })
  running.push(app.process())
  // No test may put a real question on the screen. Tests that expect one set their own answer.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 0
    dialog.showMessageBox = (async (_w: unknown, o: { cancelId?: number }) => ({ response: o.cancelId ?? 0 })) as never
    dialog.showErrorBox = () => {}
  })
  return { app, page: await app.firstWindow() }
}

export function tempRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'meicode-repo-'))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' })
  git('init', '-b', 'main')
  git('config', 'user.email', 'test@example.com')
  git('config', 'user.name', 'Test')
  git('add', '-A')
  git('commit', '-m', 'init', '--allow-empty')
  return dir
}

/** Runs a command from the palette. */
export async function command(page: Page, title: string): Promise<void> {
  await page.keyboard.press('Control+Shift+P')
  await page.getByRole('combobox').fill(`>${title}`)
  await page.getByRole('option', { name: title }).click()
}
