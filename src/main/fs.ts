import { lstat, mkdir, readdir, readFile as read, rename as move, stat, writeFile as write } from 'node:fs/promises'
import { EOL } from 'node:os'
import { dirname } from 'node:path'
import type { DirEntry, Eol, FileContent, WriteResult } from '../shared/api'

const MAX_SIZE = 50 * 1024 * 1024
const BOM = '﻿'

/** The time alone is not enough: files written in the same clock tick, or swapped in by a rename, can share it. */
async function statStamp(abs: string): Promise<{ size: number; stamp: string }> {
  const s = await stat(abs, { bigint: true })
  return { size: Number(s.size), stamp: `${s.mtimeNs}:${s.size}:${s.ino}` }
}

export async function readFile(abs: string): Promise<FileContent> {
  const { size, stamp } = await statStamp(abs)
  if (size > MAX_SIZE) return { kind: 'tooLarge', size }
  return decode(await read(abs), stamp)
}

export function decode(bytes: Buffer, stamp: string): FileContent {
  if (bytes.subarray(0, 8192).includes(0)) return { kind: 'binary' }
  let raw: string
  try {
    raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    // shortcut: UTF-8 only, other encodings show as binary; add decoding when a real file needs it
    return { kind: 'binary' }
  }
  const bom = raw.startsWith(BOM)
  const eol = (/\r?\n/.exec(raw)?.[0] ?? EOL) as Eol
  const text = (bom ? raw.slice(1) : raw).replaceAll('\r\n', '\n')
  return { kind: 'text', text, eol, bom, stamp }
}

export async function writeFile(
  abs: string,
  text: string,
  eol: Eol,
  bom: boolean,
  expectedStamp?: string
): Promise<WriteResult> {
  if (expectedStamp !== undefined) {
    const current = await statStamp(abs).catch(() => null)
    if (current && current.stamp !== expectedStamp) return { conflict: true }
  }
  await write(abs, (bom ? BOM : '') + text.replace(/\r?\n/g, eol))
  return { stamp: (await statStamp(abs)).stamp }
}

export async function readDir(abs: string, rel: string): Promise<DirEntry[]> {
  const entries = await readdir(abs, { withFileTypes: true })
  return Promise.all(
    entries.map(async (e) => ({
      name: e.name,
      path: rel ? `${rel}/${e.name}` : e.name,
      // A junction or symlink to a folder must expand like one; a broken link counts as a file.
      isDir: e.isSymbolicLink()
        ? await stat(`${abs}/${e.name}`).then((s) => s.isDirectory(), () => false)
        : e.isDirectory()
    }))
  )
}

export async function createFile(abs: string): Promise<void> {
  await mkdir(dirname(abs), { recursive: true })
  await write(abs, '', { flag: 'wx' })
}

export async function createDir(abs: string): Promise<void> {
  await mkdir(dirname(abs), { recursive: true })
  await mkdir(abs)
}

/** Node's rename silently replaces an existing file on Windows, so check first. */
export async function rename(from: string, to: string): Promise<void> {
  const caseOnly = from.toLowerCase() === to.toLowerCase()
  const taken = await lstat(to).then(() => true, () => false)
  if (taken && !caseOnly) throw new Error(`${to} already exists`)
  await mkdir(dirname(to), { recursive: true })
  await move(from, to)
}
