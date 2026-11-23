import { rgPath } from '@vscode/ripgrep'
import { execHost } from './spawn'

// Programs cannot run from inside the packaged archive.
const rg = rgPath.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked')

export async function listFiles(root: string): Promise<string[]> {
  const args = ['--files', '--hidden', '--glob', '!.git', '--path-separator', '/']
  const { stdout } = await execHost(rg, args, { cwd: root })
  return stdout.split(/\r?\n/).filter(Boolean)
}
