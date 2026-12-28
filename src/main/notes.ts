import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { FileContent, Item, NotesList, Repo } from '../shared/api'
import { isWithin } from './git'
import { gitOf, handle, known } from './ipc'
import { Store } from './store'
import { allWindows, createWindow, forgetFolder, recentFolders, requireFolder, send, type WindowContext } from './windows'

let opened: Store | undefined
export const store = (): Store => (opened ??= new Store(join(app.getPath('userData'), 'meicode.db')))

const repos = new WeakMap<WindowContext, { root: string; id: Promise<number> }>()

/** The window's repo, or null without a folder. */
export async function repoOf(ctx: WindowContext): Promise<number | null> {
  const { root } = ctx
  if (!root) return null
  let entry = repos.get(ctx)
  if (entry?.root !== root) {
    const id = gitOf(ctx)
      .identity()
      .then((repo) => {
        const id = store().repoId(repo.root, repo.originId)
        store().setHidden(id, false)
        return id
      })
    entry = { root, id }
    repos.set(ctx, entry)
    id.catch(() => repos.delete(ctx))
  }
  return entry.id
}

/** The repo that a folder is, or is in. Of nested ones, the inner. */
export const repoFor = <T extends { path: string }>(folder: string, all: T[]): T | undefined =>
  all.filter((r) => isWithin(r.path, folder)).toSorted((a, b) => b.path.length - a.path.length)[0]

/** Which repos have no place among the TODOs: removed ones, and those without a TODO that are no recent folder. */
export function withHidden({ repos, items }: { repos: Repo[]; items: Item[] }, current: number | null, recent: string[]): Repo[] {
  const used = new Set([...recent.map((f) => repoFor(f, repos)?.id), ...items.filter((i) => i.kind === 'todo').map((i) => i.repoId)])
  return repos.map((r) => ({ ...r, hidden: r.id !== current && (r.hidden || !used.has(r.id)) }))
}

/** Removes a recent folder, and its repo from the TODOs unless another recent folder is in it. Returns how many open TODOs that hides. */
function forget(folder: string): number {
  forgetFolder(known(folder))
  const { repos, items } = store().list()
  let real = folder
  try {
    real = realpathSync.native(folder)
  } catch {
    // It is gone from the disk.
  }
  const repo = repoFor(real, repos)
  if (!repo || recentFolders().some((f) => repoFor(f, repos) === repo)) return 0
  store().setHidden(repo.id, true)
  return items.filter((i) => i.kind === 'todo' && !i.done && i.repoId === repo.id).length
}

/** A handler that changes the list, so every window hears about it. */
function handleChange(channel: string, fn: Parameters<typeof handle>[1]): void {
  handle(channel, async (ctx, ...args) => {
    const result: unknown = await fn(ctx, ...args)
    allWindows().forEach((w) => send(w, 'notes:change'))
    return result
  })
}

export function registerNotesIpc(): void {
  handle('notes:list', async (ctx): Promise<NotesList> => {
    // Awaited first, so a reply never carries an older list than the reply before it.
    const current = await repoOf(ctx)
    const list = store().list()
    return { current, items: list.items, repos: withHidden(list, current, recentFolders()) }
  })
  handle('notes:read', (_ctx, id: number): FileContent => ({ kind: 'text', eol: '\n', bom: false, ...store().readNote(id) }))
  handle('notes:openRepo', async (_ctx, repoId: number) => {
    for (const ctx of allWindows()) {
      if ((await repoOf(ctx).catch(() => null)) !== repoId) continue
      if (ctx.win.isMinimized()) ctx.win.restore()
      return ctx.win.focus()
    }
    const path = store().repoPath(repoId)
    requireFolder(path)
    createWindow(path)
  })

  handleChange('workspace:forget', (_ctx, folder: string) => forget(folder))
  handleChange('notes:add', async (ctx, kind: Item['kind'], text: string) => store().add(kind, await repoOf(ctx), text))
  handleChange('notes:setText', (_ctx, id: number, text: string) => store().setText(id, text))
  handleChange('notes:setDone', (_ctx, id: number, done: boolean) => store().setDone(id, done))
  handleChange('notes:move', (_ctx, id: number, repoId: number | null) => store().move(id, repoId))
  handleChange('notes:remove', (_ctx, id: number) => store().remove(id))
  handleChange('notes:clearDone', (_ctx, repoId: number | null) => store().clearDone(repoId))
  handleChange('notes:write', (_ctx, id: number, text: string, expectedStamp?: string) =>
    store().writeNote(id, text, expectedStamp)
  )

  app.on('will-quit', () => opened?.close())
}
