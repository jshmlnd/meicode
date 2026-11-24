import { join } from 'node:path'
import { app } from 'electron'
import type { FileContent, Item, NotesList } from '../shared/api'
import { gitOf, handle } from './ipc'
import { Store } from './store'
import { allWindows, createWindow, requireFolder, send, type WindowContext } from './windows'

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
      .then((repo) => store().repoId(repo.root, repo.originId))
    entry = { root, id }
    repos.set(ctx, entry)
    id.catch(() => repos.delete(ctx))
  }
  return entry.id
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
    return { current, ...store().list() }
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
