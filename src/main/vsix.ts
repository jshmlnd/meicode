import { strFromU8, unzipSync } from 'fflate/browser' // its Node entry clashes with the bundle's own require
import { parseJsonc } from '../shared/jsonc'
import { isHarmless, type Manifest, readManifest, safePath } from '../shared/manifest'

const MAX_FILES = 10_000
const MAX_SIZE = 300_000_000

/** Null unless it is a harmless file of the extension. */
function inside(name: string): string | null {
  const path = name.startsWith('extension/') && !name.endsWith('/') ? safePath(name.slice(10)) : null
  // A path that needs tidying up is not one a packer writes.
  return path && path === name.slice(10) && isHarmless(path) ? path : null
}

/** The harmless files of a package: no program or script ever reaches the disk. */
export function unpack(bytes: Uint8Array): { manifest: Manifest; files: Map<string, Uint8Array> } {
  let [count, size] = [0, 0]
  let tooLarge = false
  let unzipped: Record<string, Uint8Array>
  try {
    unzipped = unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        const path = inside(name)
        if (path) size += originalSize
        tooLarge = ++count > MAX_FILES || size > MAX_SIZE
        if (tooLarge) throw new Error()
        return path !== null
      }
    })
  } catch {
    throw new Error(tooLarge ? 'This package is too large.' : 'This is not an extension package.')
  }
  // Keyed without case, because the disk does not tell names apart by it.
  const byName = new Map(Object.entries(unzipped).map(([name, data]) => [inside(name)!.toLowerCase(), [inside(name)!, data] as const]))
  for (const name of byName.keys()) {
    const parts = name.split('/')
    if (parts.some((_, i) => i > 0 && byName.has(parts.slice(0, i).join('/')))) throw new Error('This package is damaged.')
  }
  const files = new Map(byName.values())
  const json = (name: string): unknown => {
    try {
      return parseJsonc(strFromU8(files.get(name) ?? new Uint8Array()))
    } catch {
      return undefined
    }
  }
  const manifest = json('package.json')
  if (manifest === undefined) throw new Error('This is not an extension package.')
  return { manifest: readManifest(manifest, json('package.nls.json')), files }
}
