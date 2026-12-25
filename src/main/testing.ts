import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { deflateRawSync } from 'node:zlib'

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

/** A zip of these files, packed unless the name ends in .bin. Checksums are left at 0. */
export function makeZip(files: Record<string, string | Buffer>): Buffer {
  const locals: Buffer[] = []
  const entries: Buffer[] = []
  let at = 0
  for (const [path, content] of Object.entries(files)) {
    const name = Buffer.from(path)
    const raw = Buffer.from(content)
    const method = path.endsWith('.bin') ? 0 : 8
    const data = method ? deflateRawSync(raw) : raw
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(method, 10)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt32LE(raw.length, 24)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt32LE(at, 42)
    locals.push(local, name, data)
    entries.push(entry, name)
    at += 30 + name.length + data.length
  }
  const list = Buffer.concat(entries)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(list.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...locals, list, end])
}
