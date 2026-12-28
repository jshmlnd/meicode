// Puts GitHub's language server for Copilot into resources/copilot, from where it is shipped. Runs after "npm install".
// Not a dependency: npm would bring some 390 MB of other programs along, one of them with a license of its own.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const VERSION = '1.583.0'
const SHA256 = '6e1d548aad952238e5f0b271393cefe97ac0c9b96ed07ec224485dae0b9eeb03'

const target = join(import.meta.dirname, '../resources/copilot')
const mark = join(target, 'version.txt')
if (existsSync(mark) && readFileSync(mark, 'utf8') === VERSION) process.exit()

const response = await fetch(`https://registry.npmjs.org/@github/copilot-language-server/-/copilot-language-server-${VERSION}.tgz`)
if (!response.ok) throw new Error(`Copilot could not be downloaded: ${response.status}`)
const file = Buffer.from(await response.arrayBuffer())
if (createHash('sha256').update(file).digest('hex') !== SHA256) throw new Error('This is not the Copilot that was checked.')

const fresh = `${target}.new`
rmSync(fresh, { recursive: true, force: true })
mkdirSync(fresh, { recursive: true })
execFileSync('tar', ['-xzf', '-', '--strip-components=1', ...['bin', 'compiled'].flatMap((d) => ['linux', 'darwin'].map((os) => `--exclude=package/dist/${d}/${os}`))], {
  cwd: fresh,
  input: file
})
writeFileSync(join(fresh, 'version.txt'), VERSION)
rmSync(target, { recursive: true, force: true })
renameSync(fresh, target)
