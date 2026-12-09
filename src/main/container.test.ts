import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { configFor, findCli, reopenIn, up, type Runner } from './container'
import { tempFolder } from './testing'
import type { WindowContext } from './windows'

vi.mock('./output', () => ({ log: vi.fn() }))

const ok = (workspace = '/workspaces/p'): Runner => async (_f, _a, _c, onStderr) => {
  onStderr('building\n')
  return { code: 0, stdout: `{"outcome":"success","containerId":"c","remoteWorkspaceFolder":"${workspace}"}\n` }
}

test('the config is found in either place, the first one wins, and its name is read', () => {
  expect(configFor(tempFolder({ '.devcontainer/devcontainer.json': '// c\n{"name": "Node app", }' }))).toEqual({ name: 'Node app' })
  expect(configFor(tempFolder({ '.devcontainer.json': '{"name":"Dotfile"}' }))).toEqual({ name: 'Dotfile' })
  expect(configFor(tempFolder({ '.devcontainer/devcontainer.json': '{"name":"A"}', '.devcontainer.json': '{"name":"B"}' }))).toEqual({ name: 'A' })
  const none = tempFolder({ 'a.txt': '' })
  expect(configFor(none)).toBeNull()
  const broken = tempFolder({ '.devcontainer/devcontainer.json': 'not json at all' })
  expect(configFor(broken)).toEqual({ name: basename(broken) })
  const unnamed = tempFolder({ '.devcontainer/devcontainer.json': '{"image":"x"}' })
  expect(configFor(unnamed)).toEqual({ name: basename(unnamed) })
})

test('the CLI is the devcontainer program on the path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dc-bin-'))
  expect(findCli(dir)).toBeNull()
  writeFileSync(join(dir, 'devcontainer.cmd'), '@echo off')
  expect(findCli(dir)).toBe(join(dir, 'devcontainer.cmd'))
})

test('up asks the CLI, passes its log on, and answers with where the folder is inside', async () => {
  const root = tempFolder({ '.devcontainer/devcontainer.json': '{"name":"N"}' })
  const run = vi.fn(ok())
  const lines: string[] = []
  const inside = await up('devcontainer.cmd', root, (l) => lines.push(l), run)
  expect(run.mock.calls[0]!.slice(0, 3)).toEqual(['devcontainer.cmd', ['up', '--workspace-folder', root], root])
  expect(lines).toEqual(['building'])
  expect(inside).toEqual({ cli: 'devcontainer.cmd', root, workspace: '/workspaces/p', name: 'N' })
})

test('a failed up says why', async () => {
  const root = tempFolder({})
  const stderr = Array.from({ length: 30 }, (_, i) => `line ${i}`)
  const failing: Runner = async (_f, _a, _c, onStderr) => (stderr.forEach((l) => onStderr(l + '\n')), { code: 1, stdout: '' })
  const error = await up('c', root, () => {}, failing).catch((e: Error) => e.message)
  expect(error).toContain('line 29')
  expect(error).toContain('line 10')
  expect(error).not.toContain('line 9\n')
  await expect(up('c', root, () => {}, async () => ({ code: 0, stdout: 'plain text' }))).rejects.toThrow('no result')
  await expect(up('c', root, () => {}, async () => ({ code: 0, stdout: '{"outcome":"error","message":"boom"}' }))).rejects.toThrow('boom')
  const docker: Runner = async (_f, _a, _c, onStderr) => (onStderr('Cannot connect to the Docker daemon\n'), { code: 1, stdout: '' })
  await expect(up('c', root, () => {}, docker)).rejects.toThrow('Docker does not seem to be running')
})

function windowFor(root: string | null) {
  const reload = vi.fn()
  const ctx = { root, disposers: [], win: { webContents: { reload } } } as unknown as WindowContext
  return { ctx, reload }
}

function folderWithCli(files: Record<string, string> = { '.devcontainer/devcontainer.json': '{"name":"N"}' }) {
  const bin = mkdtempSync(join(tmpdir(), 'dc-bin-'))
  writeFileSync(join(bin, 'devcontainer.cmd'), '@echo off')
  return { root: tempFolder(files), path: bin }
}

test('reopening starts the container, remembers it on the window and reloads', async () => {
  const { root, path } = folderWithCli()
  const { ctx, reload } = windowFor(root)
  await reopenIn(ctx, { path, run: ok() })
  expect(ctx.container).toMatchObject({ root, workspace: '/workspaces/p', name: 'N' })
  expect(reload).toHaveBeenCalledOnce()
})

test('a folder without a config, or a computer without the CLI, is told so and nothing changes', async () => {
  const none = folderWithCli({ 'a.txt': '' })
  const a = windowFor(none.root)
  await expect(reopenIn(a.ctx, { path: none.path, run: ok() })).rejects.toThrow('no devcontainer.json')
  const noCli = folderWithCli()
  const b = windowFor(noCli.root)
  await expect(reopenIn(b.ctx, { path: mkdtempSync(join(tmpdir(), 'dc-empty-')), run: ok() })).rejects.toThrow('npm install -g @devcontainers/cli')
  for (const w of [a, b]) {
    expect(w.ctx.container).toBeUndefined()
    expect(w.reload).not.toHaveBeenCalled()
  }
  await expect(reopenIn(windowFor(null).ctx, { path: none.path, run: ok() })).rejects.toThrow('Open a folder')
})

test('a failed up leaves the window as it was and can be tried again; two at once are refused', async () => {
  const { root, path } = folderWithCli()
  const { ctx, reload } = windowFor(root)
  let release!: () => void
  const slow: Runner = () => new Promise((r) => (release = () => r({ code: 1, stdout: '' })))
  const first = reopenIn(ctx, { path, run: slow }).catch((e: Error) => e)
  await new Promise((r) => setTimeout(r, 10))
  await expect(reopenIn(ctx, { path, run: ok() })).rejects.toThrow('Already starting')
  release()
  expect(await first).toBeInstanceOf(Error)
  expect(ctx.container).toBeUndefined()
  expect(reload).not.toHaveBeenCalled()
  await reopenIn(ctx, { path, run: ok() })
  expect(ctx.container).toBeDefined()
})
