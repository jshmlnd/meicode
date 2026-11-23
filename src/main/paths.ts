import { isAbsolute, relative, resolve, sep } from 'node:path'

/** Turns a renderer-supplied path into an absolute one, or throws if it leaves the workspace. */
export function resolveInWorkspace(root: string, rel: string): string {
  // ':' covers drive letters and NTFS alternate data streams.
  if (typeof rel === 'string' && !/[:\0]/.test(rel)) {
    const abs = resolve(root, rel)
    const back = relative(root, abs)
    if (back !== '..' && !back.startsWith('..' + sep) && !isAbsolute(back)) return abs
  }
  throw new Error('outside workspace')
}

export function toRel(root: string, abs: string): string {
  return relative(root, abs).replaceAll(sep, '/')
}
