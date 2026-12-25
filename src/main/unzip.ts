import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { resolveInWorkspace } from './paths'

const END = 0x06054b50
const ENTRY = 0x02014b50
const MAX_ENTRIES = 50_000

/** The files of a zip, by name. `want` picks them before they are unpacked. */
export function* unzip(zip: Buffer, want: (name: string) => boolean, maxBytes: number): Generator<[name: string, bytes: Buffer]> {
  const broken = () => new Error('The package is damaged.')
  let end = zip.length - 22
  // A comment may follow the last record.
  while (end >= 0 && zip.readUInt32LE(end) !== END) end--
  if (end < 0) throw broken()
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  if (count === 0xffff || at === 0xffffffff || count > MAX_ENTRIES) throw new Error('The package is too large.')
  let left = maxBytes
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== ENTRY) throw broken()
    const flags = zip.readUInt16LE(at + 8)
    const method = zip.readUInt16LE(at + 10)
    const packed = zip.readUInt32LE(at + 20)
    const size = zip.readUInt32LE(at + 24)
    const nameEnd = at + 46 + zip.readUInt16LE(at + 28)
    const local = zip.readUInt32LE(at + 42)
    const name = zip.toString('utf8', at + 46, nameEnd).replaceAll('\\', '/')
    at = nameEnd + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    if (name.endsWith('/') || !want(name)) continue
    if (size > left) throw new Error('The package is too large.')
    left -= size
    if (flags & 1 || local + 30 > zip.length) throw broken()
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const data = zip.subarray(start, start + packed)
    if (method !== 0 && method !== 8) throw broken()
    // The size is only a claim; a bomb stops here.
    const bytes = method === 0 ? data : size === 0 ? Buffer.alloc(0) : inflateRawSync(data, { maxOutputLength: size })
    if (bytes.length !== size) throw broken()
    yield [name, bytes]
  }
}

/** Unpacks into `dir`; a name that leads out of it fails. */
export async function unzipTo(dir: string, zip: Buffer, rename: (name: string) => string | null, maxBytes: number): Promise<void> {
  for (const [name, bytes] of unzip(zip, (n) => rename(n) !== null, maxBytes)) {
    const abs = resolveInWorkspace(dir, rename(name)!)
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, bytes)
  }
}
