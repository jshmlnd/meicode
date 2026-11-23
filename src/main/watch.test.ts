import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import type { FsEvent } from '../shared/api'
import { watchFolder } from './watch'

test('reports adds and git state, ignores git internals', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meicode-watch-'))
  mkdirSync(join(dir, '.git'))
  const seen: FsEvent[] = []
  const stop = watchFolder(dir, (e) => seen.push(...e))
  writeFileSync(join(dir, 'new.txt'), 'x')
  writeFileSync(join(dir, '.git', 'COMMIT_EDITMSG'), 'x')
  writeFileSync(join(dir, '.git', 'index'), 'x')
  await vi.waitFor(() => {
    expect(seen).toContainEqual({ type: 'add', path: 'new.txt' })
    expect(seen).toContainEqual({ type: 'change', path: '.git' })
  })
  expect(seen.some((e) => e.path.includes('COMMIT_EDITMSG'))).toBe(false)
  stop()
})

test('a burst too big for the watcher still says that something changed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meicode-watch-'))
  const seen: FsEvent[] = []
  const stop = watchFolder(dir, (e) => seen.push(...e))
  // Blocks the event loop while Windows fills its fixed-size event buffer.
  for (let i = 0; i < 3000; i++) writeFileSync(join(dir, `some-rather-long-file-name-to-fill-the-buffer-${i}.txt`), 'x')
  await vi.waitFor(() => expect(seen).toContainEqual({ type: 'change', path: '' }), 5000)
  stop()
}, 20_000)
