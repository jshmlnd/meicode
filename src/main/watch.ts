import { existsSync, realpathSync, watch } from 'node:fs'
import { join, sep } from 'node:path'
import type { FsEvent } from '../shared/api'

export function watchFolder(root: string, emit: (e: FsEvent[]) => void): () => void {
  const pending = new Map<string, 'rename' | 'change'>()
  let timer: NodeJS.Timeout | undefined

  const flush = () => {
    timer = undefined
    const events = [...pending].map(
      ([path, kind]): FsEvent => ({
        path,
        type: path === '.git' || kind === 'change' ? 'change' : existsSync(join(root, path)) ? 'add' : 'unlink'
      })
    )
    pending.clear()
    emit(events)
  }

  // libuv aborts the whole process when watching an 8.3 short path (C:/Users/ADMINI~1).
  const watcher = watch(realpathSync.native(root), { recursive: true }, (kind, name) => {
    if (!name) return
    let path = name.replaceAll(sep, '/')
    if (path === '.git' || path.startsWith('.git/')) {
      if (path !== '.git/HEAD' && path !== '.git/index') return
      path = '.git'
    }
    // An add followed by a write must still be reported as an add.
    if (pending.get(path) !== 'rename') pending.set(path, kind)
    timer ??= setTimeout(flush, 100)
  })
  // Deleting the watched folder raises an error event, which would crash the app if unhandled.
  watcher.on('error', () => watcher.close())

  return () => {
    clearTimeout(timer)
    watcher.close()
  }
}
