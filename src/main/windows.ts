import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, dialog, session, shell, type WebContents } from 'electron'
import type { Inside } from '../shared/container'
import { addRecent } from './recent'
import { watchFolder } from './watch'

export interface WindowContext {
  win: BrowserWindow
  root: string | null
  disposers: (() => void)[]
  /** The LiveShare code this window was opened to join. */
  join?: { code: string }
  /** Set when this window runs its tools inside the folder's dev container. */
  container?: Inside
}

/** Test runs stay off the screen, at full speed. */
const hidden = !!process.env['MEICODE_E2E']

const contexts = new Map<WebContents, WindowContext>()
/** Folders waiting for their window's reload; the old page keeps its root until it is really gone. */
const pendingRoots = new Map<WindowContext, string>()
let recentChanged = () => {}
export const onRecentChanged = (cb: () => void) => void (recentChanged = cb)

const stateFile = () => join(app.getPath('userData'), 'state.json')

export function createWindow(folder: string | null, joining?: { code: string }): WindowContext {
  const win = new BrowserWindow({
    title: 'meicode',
    width: 1280,
    height: 800,
    backgroundColor: '#1e1c1e',
    show: !hidden,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      offscreen: hidden
    }
  })
  const ctx: WindowContext = { win, root: null, disposers: [], join: joining }
  contexts.set(win.webContents, ctx)
  const contents = win.webContents

  win.webContents.on('will-prevent-unload', (e) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      message: 'You have unsaved changes. Close anyway?',
      buttons: ['Close', 'Cancel'],
      defaultId: 1,
      cancelId: 1
    })
    if (choice === 0) e.preventDefault()
    else pendingRoots.delete(ctx)
  })
  win.webContents.on('did-navigate', () => {
    dispose(ctx)
    const root = pendingRoots.get(ctx)
    if (root) {
      ctx.root = root
      pendingRoots.delete(ctx)
    }
    // Another folder is not in that folder's container.
    if (ctx.container && ctx.container.root !== ctx.root) ctx.container = undefined
    if (ctx.root) ctx.disposers.push(watchFolder(ctx.root, (events) => send(ctx, 'fs:event', events)))
    win.setTitle(ctx.root ? `${basename(ctx.root)}${ctx.container ? ` [Dev Container: ${ctx.container.name}]` : ''} - meicode` : 'meicode')
  })
  // The page is an app, not a browser: a dropped file or stray link must not replace it.
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.on('page-title-updated', (e) => e.preventDefault())
  win.on('closed', () => {
    dispose(ctx)
    contexts.delete(contents)
  })

  if (folder) {
    pendingRoots.set(ctx, folder)
    rememberFolder(folder)
  }
  load(win)
  return ctx
}

const page = join(import.meta.dirname, '../renderer')

/** To the content rules every file is the page's own, network folders included; only those of the app are. */
export function onlyOwnFiles(): void {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['file:///*', 'file://*/*'] }, ({ url }, done) => {
    let own = false
    try {
      own = fileURLToPath(url).startsWith(page + sep)
    } catch {
      // Not a path.
    }
    done({ cancel: !own })
  })
}

function load(win: BrowserWindow): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(page, 'index.html'))
}

function dispose(ctx: WindowContext): void {
  for (const d of ctx.disposers.splice(0)) d()
}

export function send(ctx: WindowContext, channel: string, ...args: unknown[]): void {
  if (!ctx.win.isDestroyed()) ctx.win.webContents.send(channel, ...args)
}

export const allWindows = (): WindowContext[] => [...contexts.values()]

export function contextFor(sender: WebContents): WindowContext {
  const ctx = contexts.get(sender)
  if (!ctx) throw new Error('unknown window')
  return ctx
}

export function requireFolder(folder: string): void {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Error(`Folder not found: ${folder}`)
}

export function setRoot(ctx: WindowContext, folder: string): void {
  requireFolder(folder)
  pendingRoots.set(ctx, folder)
  rememberFolder(folder)
  ctx.win.webContents.reload()
}

export function recentFolders(): string[] {
  try {
    const list: unknown = JSON.parse(readFileSync(stateFile(), 'utf8')).recent
    return Array.isArray(list) ? list.filter((f) => typeof f === 'string') : []
  } catch {
    return []
  }
}

function rememberFolder(folder: string): void {
  writeFileSync(stateFile(), JSON.stringify({ recent: addRecent(recentFolders(), folder) }))
  recentChanged()
}

export async function openFolderDialog(ctx: WindowContext): Promise<void> {
  const { filePaths } = await dialog.showOpenDialog(ctx.win, { properties: ['openDirectory'] })
  if (filePaths[0]) setRoot(ctx, filePaths[0])
}
