import { inflateRawSync } from 'node:zlib'
import { parseJsonc } from '../shared/jsonc'
import { isHarmless, type Manifest, readManifest, safePath } from '../shared/manifest'

const MAX_FILES = 10_000
const MAX_SIZE = 300_000_000
const MAX_MANIFEST = 5_000_000
const NOT = 'This is not an extension package.'
const DAMAGED = 'This package is damaged.'
const TOO_LARGE = 'This package is too large.'

/** Null unless it is a harmless file of the extension. */
function inside(name: string): string | null {
  const path = name.startsWith('extension/') && !name.endsWith('/') ? safePath(name.slice(10)) : null
  // A path that needs tidying up is not one a packer writes.
  return path && path === name.slice(10) && isHarmless(path) ? path : null
}

interface Entry { path: string; method: number; packed: number; size: number; at: number }

/** The harmless files listed at the end of a zip file. */
function entries(zip: Buffer): Entry[] {
  // After it comes at most a comment.
  const end = zip.lastIndexOf('PK\x05\x06')
  if (end < 0 || end + 22 > zip.length) throw new Error(NOT)
  const count = zip.readUInt16LE(end + 10)
  if (count > MAX_FILES) throw new Error(TOO_LARGE)
  const found: Entry[] = []
  let at = zip.readUInt32LE(end + 16)
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error(DAMAGED)
    const nameEnd = at + 46 + zip.readUInt16LE(at + 28)
    const path = inside(zip.toString('utf8', at + 46, nameEnd))
    if (path) {
      found.push({ path, method: zip.readUInt16LE(at + 10), packed: zip.readUInt32LE(at + 20), size: zip.readUInt32LE(at + 24), at: zip.readUInt32LE(at + 42) })
    }
    at = nameEnd + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return found
}

function read(zip: Buffer, { method, packed, size, at }: Entry): Uint8Array {
  if (zip.readUInt32LE(at) !== 0x04034b50) throw new Error(DAMAGED)
  const from = at + 30 + zip.readUInt16LE(at + 26) + zip.readUInt16LE(at + 28)
  if (from + packed > zip.length) throw new Error(DAMAGED)
  const data = zip.subarray(from, from + packed)
  // Stops as soon as there is more than was said.
  const file = method === 0 ? data : method === 8 ? inflateRawSync(data, { maxOutputLength: Math.max(size, 1) }) : null
  if (file?.length !== size) throw new Error(DAMAGED)
  return new Uint8Array(file)
}

function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  try {
    const list = entries(zip)
    if (list.reduce((sum, e) => sum + e.size, 0) > MAX_SIZE) throw new Error(TOO_LARGE)
    if (list.some((e) => /^package(\.nls)?\.json$/i.test(e.path) && e.size > MAX_MANIFEST)) throw new Error(TOO_LARGE)
    // Entries that share their data could be unpacked for hours.
    if (list.reduce((sum, e) => sum + e.packed, 0) > zip.length) throw new Error(DAMAGED)
    // Keyed without case, because the disk does not tell names apart by it.
    return new Map(new Map(list.map((e) => [e.path.toLowerCase(), [e.path, read(zip, e)] as const])).values())
  } catch (e) {
    throw [NOT, DAMAGED, TOO_LARGE].includes((e as Error).message) ? e : new Error(DAMAGED)
  }
}

/** The harmless files of a package: no program or script ever reaches the disk. */
export function unpack(bytes: Uint8Array): { manifest: Manifest; files: Map<string, Uint8Array> } {
  const files = unzip(bytes)
  const names = new Set([...files.keys()].map((name) => name.toLowerCase()))
  for (const name of names) {
    const parts = name.split('/')
    if (parts.some((_, i) => i > 0 && names.has(parts.slice(0, i).join('/')))) throw new Error(DAMAGED)
  }
  const json = (name: string): unknown => {
    try {
      return parseJsonc(new TextDecoder().decode(files.get(name)))
    } catch {
      return undefined
    }
  }
  const manifest = json('package.json')
  if (manifest === undefined) throw new Error(NOT)
  return { manifest: readManifest(manifest, json('package.nls.json')), files }
}
