import type { ChildProcess } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { dialog, ipcMain } from 'electron'
import type { GitResult } from '../shared/api'
import { gitHubRepo } from '../shared/github'
import { QUIET } from './git'
import { handle } from './ipc'
import { log } from './output'
import { execHost, killTree } from './spawn'
import { contextFor, createWindow, setRoot, type WindowContext } from './windows'
import { ask } from './workflow'

// Windows takes these for devices, whatever comes after the dot.
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i
const SSH = /^\w[\w.-]*@\w[\w.-]*:(?=[\w~/])[\w.~/-]+$/

/** Null unless it is an address git may fetch from, without sign-in details, and its name can be a folder. */
export function cloneUrl(typed: string): { url: string; folder: string } | null {
  const text = typeof typed === 'string' ? typed.trim() : ''
  const short = gitHubRepo(`github.com/${text}`)
  const url = short ? `https://github.com/${short.owner}/${short.name}.git` : text
  if (url.length > 500 || !/^[\w.@:/~-]+$/.test(url)) return null
  if (!SSH.test(url)) {
    if (!URL.canParse(url)) return null
    const { protocol, username, password, hostname } = new URL(url)
    const open = protocol === 'https:' ? !username : protocol === 'ssh:'
    if (!open || password || !/^\w/.test(hostname)) return null
  }
  const name = url.replace(/\/+$/, '').replace(/\.git$/, '').split(SSH.test(url) ? /[/:]/ : '/').at(-1)!
  const host = /^[a-z]+:\/\/[^/]*\/*$/.test(url)
  const folder = !host && /^\w[\w.@~-]{0,200}$/.test(name) && !name.endsWith('.') && !RESERVED.test(name) ? name : null
  return folder && (!short || /^\w/.test(short.owner)) ? { url, folder } : null
}

/** A folder that exists is never touched; one that this made goes when the clone fails. */
export async function cloneInto(
  url: string,
  dest: string,
  o: { log(text: string): void; protocols: string; onStart?: (child: ChildProcess) => void }
): Promise<GitResult> {
  try {
    await mkdir(dest)
  } catch (e) {
    const exists = (e as NodeJS.ErrnoException).code === 'EEXIST'
    return { ok: false, code: 'failed', output: exists ? `${dest} already exists.` : (e as Error).message }
  }
  let last = 0
  const { code, stdout, stderr } = await execHost('git', ['clone', '--progress', '--no-recurse-submodules', '--', url, dest], {
    cwd: dirname(dest),
    env: { ...QUIET, GIT_ALLOW_PROTOCOL: o.protocols },
    onStart: (child) => {
      child.stderr?.on('data', (data) => {
        if (Date.now() - last < 1000) return
        last = Date.now()
        const line = String(data).split(/[\r\n]+/).findLast((l) => l.trim())
        if (line) o.log(line.trim())
      })
      o.onStart?.(child)
    }
  })
  // Progress rewrites its line.
  const output = (stdout + stderr).split(/[\r\n]+/).filter((l) => l.trim() && !/\d+% /.test(l)).join('\n')
  if (code === 0) return { ok: true, output }
  await rm(dest, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
  return { ok: false, code: 'failed', output }
}

const running = new Map<WindowContext, () => void>()

async function clone(ctx: WindowContext, typed: string): Promise<GitResult> {
  const from = cloneUrl(typed)
  if (!from) return { ok: false, code: 'failed', output: `${typed.slice(0, 200)} cannot be cloned. Type owner/name, or an https or ssh address without a password.` }
  if (running.has(ctx)) return { ok: false, code: 'failed', output: 'Another clone is still running.' }
  const { filePaths } = await dialog.showOpenDialog(ctx.win, {
    properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Clone Here', title: `Clone ${from.folder} into`
  })
  if (!filePaths[0]) return { ok: false, code: 'cancelled', output: '' }
  const dest = join(filePaths[0], from.folder)
  let cancelled = false
  let child: ChildProcess | undefined
  const cancel = () => {
    cancelled = true
    if (child) killTree(child)
  }
  running.set(ctx, cancel)
  ctx.disposers.push(cancel)
  log(ctx, 'Git', `> git clone ${from.url}`)
  // Tests clone from a folder.
  const protocols = `https:ssh${process.env['MEICODE_E2E'] ? ':file:http' : ''}`
  const result = await cloneInto(from.url, dest, { log: (text) => log(ctx, 'Git', text), protocols, onStart: (c) => (child = c) })
  running.delete(ctx)
  ctx.disposers = ctx.disposers.filter((d) => d !== cancel)
  if (result.output) log(ctx, 'Git', result.output)
  if (!result.ok) return cancelled ? { ok: false, code: 'cancelled', output: '' } : result
  const answer = await ask(ctx, `${basename(dest)} was cloned.`, ['Open', 'Open in New Window', 'Cancel'])
  if (answer === 0) setRoot(ctx, dest)
  if (answer === 1) createWindow(dest)
  return result
}

export function registerCloneIpc(): void {
  handle('github:clone', clone)
  ipcMain.on('github:cancelClone', (e) => running.get(contextFor(e.sender))?.())
}
