import { existsSync, type FSWatcher, realpathSync, watch } from 'node:fs'
import { join, sep } from 'node:path'
import type { FsEvent } from '../shared/api'

export function watchFolder(root: string, emit: (e: FsEvent[]) => void): () => void {
  const pending = new Map<string, 'rename' | 'change'>()
  let timer: NodeJS.Timeout | undefined
  let watcher: FSWatcher | undefined
  let retry: NodeJS.Timeout | undefined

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

  const note = (path: string, kind: 'rename' | 'change') => {
    // An add followed by a write must still be reported as an add.
    if (pending.get(path) !== 'rename') pending.set(path, kind)
    timer ??= setTimeout(flush, 100)
  }

  const start = () => {
    // Deleted or unreachable folder: keep trying, it may come back.
    if (!existsSync(root)) return void (retry = setTimeout(start, 2000))
    // libuv aborts the whole process when watching an 8.3 short path (C:/Users/ADMINI~1).
    watcher = watch(realpathSync.native(root), { recursive: true }, (kind, name) => {
      // Windows drops events when its buffer overflows and reports one without a name.
      if (!name) return note('', 'change')
      let path = name.replaceAll(sep, '/')
      if (path === '.git' || path.startsWith('.git/')) {
        if (path !== '.git/HEAD' && path !== '.git/index') return
        path = '.git'
      }
      note(path, kind)
    })
    watcher.on('error', () => {
      watcher?.close()
      note('', 'change')
      retry = setTimeout(start, 2000)
    })
  }
  start()

  return () => {
    clearTimeout(timer)
    clearTimeout(retry)
    watcher?.close()
  }
}
