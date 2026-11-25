import { lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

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

/** The path as the disk spells it, behind links. What is not there keeps its given name. */
export function realPath(abs: string): string {
  let existing = resolve(abs)
  let rest = ''
  while (!lstatSync(existing, { throwIfNoEntry: false }) && dirname(existing) !== existing) {
    rest = join(basename(existing), rest)
    existing = dirname(existing)
  }
  return join(realpathSync.native(existing), rest)
}

/** Like resolveInWorkspace, for the agent: no link leads it out, and git's own folder, where files can run commands, is closed. */
export function agentPath(root: string, rel: string): string {
  const realRoot = realpathSync.native(root)
  const abs = realPath(resolveInWorkspace(root, rel))
  // Windows ignores dots and spaces at the end of a name.
  if (abs.split(sep).some((part) => part.replace(/[. ]+$/, '').toLowerCase() === '.git')) {
    throw new Error('The .git folder is off limits.')
  }
  return resolveInWorkspace(realRoot, relative(realRoot, abs))
}

export function toRel(root: string, abs: string): string {
  return relative(root, abs).replaceAll(sep, '/')
}

/** An existing file's workspace path as the disk spells it, so one file never gets two names. */
export function canonicalRel(root: string, abs: string): string {
  const real = toRel(realpathSync.native(root), realpathSync.native(abs))
  // Behind a link that leads out of the workspace, only the lexical path is usable.
  return real.startsWith('..') || isAbsolute(real) ? toRel(root, abs) : real
}
