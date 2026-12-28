// Runs Inno Setup, wherever it is installed. Part of "npm run dist".
import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'

const KEY = 'Microsoft\\Windows\\CurrentVersion\\Uninstall\\Inno Setup 7_is1'

function find() {
  for (const root of ['HKCU\\Software', 'HKLM\\Software', 'HKLM\\Software\\WOW6432Node']) {
    try {
      const found = execFileSync('reg', ['query', `${root}\\${KEY}`, '/v', 'InstallLocation'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      return join(/REG_SZ\s+(.+?)\s*$/m.exec(found)[1], 'ISCC.exe')
    } catch {
      // Not under this one.
    }
  }
  console.error('Inno Setup 7 is not installed. Get it from https://jrsoftware.org/isdl.php')
  process.exit(1)
}

process.exit(spawnSync(find(), ['/Qp', join(import.meta.dirname, 'installer.iss')], { stdio: 'inherit' }).status ?? 1)
