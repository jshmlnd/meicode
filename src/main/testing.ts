import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/** A temp folder for tests. */
export function tempFolder(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'meicode-test-'))
  put(dir, files)
  return dir
}

export function put(dir: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

export const gitIn = (dir: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' })

/** A temp git repo, committed if it has files. Settings are pinned so the machine's own git config cannot matter. */
export function tempRepo(files: Record<string, string> = {}, autocrlf = 'false'): string {
  const dir = tempFolder(files)
  gitIn(dir, 'init', '-b', 'main')
  const config = {
    'user.email': 'test@example.com',
    'user.name': 'Test',
    'core.autocrlf': autocrlf,
    'commit.gpgsign': 'false',
    'push.autoSetupRemote': 'false',
    'push.default': 'simple'
  }
  for (const [k, v] of Object.entries(config)) gitIn(dir, 'config', k, v)
  if (Object.keys(files).length > 0) {
    gitIn(dir, 'add', '-A')
    gitIn(dir, 'commit', '-m', 'init')
  }
  return dir
}
