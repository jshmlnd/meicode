import { readFileSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { app, ipcMain, shell } from 'electron'
import type { Eol, Settings } from '../shared/api'
import { registerAgentIpc } from './agent'
import { registerAiIpc } from './ai'
import { registerExtensionsIpc } from './extensions'
import { registerCloneIpc } from './clone'
import { registerContainerIpc } from './container'
import { registerDebugIpc } from './debug'
import * as files from './fs'
import { registerFormatIpc } from './formatters'
import { Git } from './git'
import { noteRename, noteVersion, registerHistoryIpc } from './history'
import { registerGitHubIpc } from './github'
import { registerLiveshareIpc } from './liveshare'
import { registerLspIpc } from './lsp'
import { registerNotesIpc } from './notes'
import { log } from './output'
import { createPty, registerPtyEvents } from './pty'
import { registerReviewIpc } from './review'
import { registerSkillsIpc } from './skills'
import { canonicalRel, realPath, resolveInWorkspace } from './paths'
import { listFiles, searchText } from './search'
import { cancelSteps } from './steps'
import { DEFAULT_SETTINGS, loadSettings, setSetting, watchSettings } from './settings'
import {
  allWindows, contextFor, createWindow, openFolderDialog, recentFolders, send, setRoot, type WindowContext
} from './windows'
import { ask, commit, noteSave, push, registerWorkflowIpc } from './workflow'

const settingsFile = () => join(app.getPath('userData'), 'settings.json')
export const currentSettings = (): Settings => loadSettings(settingsFile())

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function handle(channel: string, fn: (ctx: WindowContext, ...args: any[]) => unknown): void {
  ipcMain.handle(channel, (event, ...args) => fn(contextFor(event.sender), ...args))
}

export function rootOf(ctx: WindowContext): string {
  if (!ctx.root) throw new Error('no folder open')
  return ctx.root
}

const inside = (ctx: WindowContext, rel: string) => resolveInWorkspace(rootOf(ctx), rel)

/** Like `inside`, but refuses the workspace folder itself: it must not be renamed or trashed. */
function insideNotRoot(ctx: WindowContext, rel: string): string {
  const abs = inside(ctx, rel)
  if (abs === resolveInWorkspace(rootOf(ctx), '')) throw new Error('cannot change the workspace folder itself')
  return abs
}

const gits = new WeakMap<WindowContext, { root: string; git: Git }>()
export function gitOf(ctx: WindowContext): Git {
  const root = rootOf(ctx)
  let entry = gits.get(ctx)
  if (entry?.root !== root) {
    entry = { root, git: new Git(root, (text) => log(ctx, 'Git', text)) }
    gits.set(ctx, entry)
  }
  return entry.git
}

export function registerIpc(): void {
  handle('workspace:root', (ctx) => ctx.root)
  handle('workspace:openFolder', (ctx) => openFolderDialog(ctx))
  handle('workspace:newWindow', () => void createWindow(null))
  handle('workspace:recent', () => recentFolders())
  handle('workspace:open', (ctx, folder: string) => {
    if (!recentFolders().includes(folder)) throw new Error('not a recent folder')
    setRoot(ctx, folder)
  })

  handle('workspace:reveal', (ctx, rel: string) => shell.showItemInFolder(inside(ctx, rel)))
  handle('workspace:ask', (ctx, message: string, buttons: string[]) => ask(ctx, message, buttons))

  handle('settings:get', () => currentSettings())
  handle('settings:readRaw', () => {
    try {
      return readFileSync(settingsFile(), 'utf8')
    } catch {
      return JSON.stringify(DEFAULT_SETTINGS, null, 2) + '\n'
    }
  })
  handle('settings:writeRaw', (_ctx, text: string) => writeFileSync(settingsFile(), text))
  const tell = (s: Settings) => allWindows().forEach((ctx) => send(ctx, 'settings:change', s))
  handle('settings:set', (_ctx, key: keyof Settings, value: unknown) => {
    setSetting(settingsFile(), key, value)
    tell(currentSettings())
  })
  watchSettings(settingsFile(), tell)

  handle('pty:create', (ctx, cols: number, rows: number) =>
    createPty(ctx, currentSettings()['terminal.shell'], cols, rows)
  )
  registerPtyEvents()

  handle('git:status', (ctx) => gitOf(ctx).status())
  handle('git:show', (ctx, ref: 'HEAD' | 'INDEX', rel: string) => gitOf(ctx).show(ref, rel))
  handle('git:blame', (ctx, rel: string) => gitOf(ctx).blame(rel))
  handle('git:writeIndex', (ctx, rel: string, expected: string, text: string) =>
    gitOf(ctx).writeIndex(rel, expected, text)
  )
  handle('git:stage', (ctx, paths: string[]) => gitOf(ctx).stage(paths))
  handle('git:unstage', (ctx, paths: string[]) => gitOf(ctx).unstage(paths))
  handle('git:commit', (ctx, message: string) => commit(ctx, message))
  handle('git:cancel', (ctx) => {
    cancelSteps(ctx)
    gitOf(ctx).cancel()
  })
  handle('git:branches', (ctx) => gitOf(ctx).branches())
  handle('git:checkout', (ctx, name: string, create: boolean) => gitOf(ctx).checkout(name, create))
  handle('git:pull', (ctx) => gitOf(ctx).pull())
  handle('git:push', (ctx, setUpstream: boolean) => push(ctx, setUpstream))
  handle('git:stash', (ctx, action: 'push' | 'pop') => gitOf(ctx).stash(action))

  registerNotesIpc()
  registerWorkflowIpc()
  registerAiIpc()
  registerAgentIpc()
  registerSkillsIpc()
  registerLspIpc()
  registerContainerIpc()
  registerFormatIpc()
  registerExtensionsIpc()
  registerGitHubIpc()
  registerCloneIpc()
  registerReviewIpc()
  registerHistoryIpc()
  registerDebugIpc(() => currentSettings()['debug.jsDebugPath'])
  registerLiveshareIpc({
    server: () => currentSettings()['liveshare.server'],
    name: () => currentSettings()['liveshare.name'] ?? userInfo().username
  })

  handle('search:text', (ctx, query: string, opts: { regex: boolean; caseSensitive: boolean }) =>
    searchText(rootOf(ctx), query, opts)
  )
  handle('search:files', (ctx) => listFiles(rootOf(ctx)))

  handle('fs:read', (ctx, rel: string) => files.readFile(inside(ctx, rel)))
  handle('fs:write', async (ctx, rel: string, text: string, eol: Eol, bom: boolean, expectedStamp?: string) => {
    const abs = inside(ctx, rel)
    noteSave(abs)
    await noteVersion(ctx, abs, 'before')
    const result = await files.writeFile(abs, text, eol, bom, expectedStamp)
    if ('stamp' in result) await noteVersion(ctx, abs, 'save')
    return result
  })
  handle('fs:readDir', (ctx, rel: string) => files.readDir(inside(ctx, rel), rel))
  const named = async (ctx: WindowContext, rel: string, make: (abs: string) => Promise<void>) => {
    const abs = insideNotRoot(ctx, rel)
    await make(abs)
    return canonicalRel(rootOf(ctx), abs)
  }
  handle('fs:createFile', (ctx, rel: string) => named(ctx, rel, files.createFile))
  handle('fs:createDir', (ctx, rel: string) => named(ctx, rel, files.createDir))
  handle('fs:rename', (ctx, from: string, to: string) =>
    named(ctx, to, async (abs) => {
      const old = insideNotRoot(ctx, from)
      let real = old
      try {
        real = realPath(old)
      } catch {
        // A broken link has no versions.
      }
      await files.rename(old, abs)
      await noteRename(ctx, real, abs)
    })
  )
  handle('fs:trash', async (ctx, rel: string) => {
    const abs = insideNotRoot(ctx, rel)
    await noteVersion(ctx, abs, 'before')
    await shell.trashItem(abs)
  })
}
