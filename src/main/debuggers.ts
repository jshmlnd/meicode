import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { app } from 'electron'
import type { DebuggerId, DebuggerInfo } from '../shared/api'
import type { Inside } from '../shared/container'
import { findInside } from './container'
import { download } from './download'
import { resolveInWorkspace } from './paths'
import { execProgram, spawnServer, startProgram } from './spawn'
import { unzipTo } from './unzip'

const MAX_UNPACKED = 200 * 1024 * 1024

interface Debugger { name: string; detail: string; version: string; url: string; sha256: string; bytes: number; main: string }
/** Fixed versions: only exactly these files are ever run. */
const DEBUGGERS: Record<DebuggerId, Debugger> = {
  js: {
    name: 'JavaScript and TypeScript',
    detail: 'js-debug by Microsoft, from GitHub',
    version: '1.151.0',
    url: 'https://github.com/microsoft/vscode-js-debug/releases/download/v1.151.0/js-debug-dap-v1.151.0.tar.gz',
    sha256: 'e106f4b93e28240a6d02587709c9b243b866f0fa4a2db3fc44d6e7f69bef27d4',
    bytes: 1_265_567,
    main: 'js-debug/src/dapDebugServer.js'
  },
  python: {
    name: 'Python',
    detail: 'debugpy by Microsoft, from PyPI',
    version: '1.8.23',
    url: 'https://files.pythonhosted.org/packages/04/90/727107de3bd0293183e511ef2dd89b2997b115593dfb8b0f58307f2ef11c/debugpy-1.8.23-py2.py3-none-any.whl',
    sha256: '3de923cdca73124a59f380cef34fbfd7c04d1b9640128247551959f85a9c9813',
    bytes: 3_359_241,
    main: 'debugpy/adapter/__main__.py'
  }
}

const home = () => join(app.getPath('userData'), 'debuggers')
const folder = (id: DebuggerId) => join(home(), `${id}-${DEBUGGERS[id].version}`)
const known = (id: unknown): DebuggerId => {
  if (typeof id !== 'string' || !Object.hasOwn(DEBUGGERS, id)) throw new Error('Meicode does not know this debugger.')
  return id as DebuggerId
}

export const debuggers = (): DebuggerInfo[] =>
  (Object.keys(DEBUGGERS) as DebuggerId[]).map((id) => {
    const { name, detail, version, bytes, main } = DEBUGGERS[id]
    return { id, name, detail, version, bytes, installed: existsSync(join(folder(id), main)) }
  })

/** The files of a tar. Links and devices are left out. */
export function* untar(tar: Buffer): Generator<[name: string, bytes: Buffer]> {
  const text = (from: number, length: number) => tar.toString('utf8', from, from + length).replace(/\0.*$/s, '')
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0; ) {
    const size = parseInt(text(at + 124, 12).trim() || '0', 8)
    const type = text(at + 156, 1)
    if (!Number.isInteger(size) || at + 512 + size > tar.length) throw new Error('The package is damaged.')
    const prefix = text(at + 345, 155)
    if (type === '' || type === '0') yield [(prefix ? `${prefix}/` : '') + text(at, 100), tar.subarray(at + 512, at + 512 + size)]
    // The files of the fixed versions above need no long names.
    else if (type === 'L' || type === 'x') throw new Error('The package has names that are too long.')
    at += 512 + Math.ceil(size / 512) * 512
  }
}

const installing = new Map<DebuggerId, Promise<void>>()
/** Downloads a debugger; asking twice waits for the same download. */
export function installDebugger(wanted: unknown): Promise<void> {
  const id = known(wanted)
  let running = installing.get(id)
  if (!running) {
    running = install(id).finally(() => installing.delete(id))
    installing.set(id, running)
  }
  return running
}

async function install(id: DebuggerId): Promise<void> {
  const { url, sha256, bytes, main } = DEBUGGERS[id]
  const file = await download(url, bytes, sha256)
  const fresh = join(home(), `.new-${randomUUID()}`)
  try {
    await mkdir(fresh, { recursive: true })
    if (url.endsWith('.gz')) {
      for (const [name, content] of untar(gunzipSync(file, { maxOutputLength: MAX_UNPACKED }))) {
        const abs = resolveInWorkspace(fresh, name)
        await mkdir(dirname(abs), { recursive: true })
        await writeFile(abs, content)
      }
    } else await unzipTo(fresh, file, (name) => name, MAX_UNPACKED)
    if (!existsSync(join(fresh, main))) throw new Error('The package is damaged.')
    // Without one, Node obeys a package.json in any folder above, such as the user's own.
    await writeFile(join(fresh, 'package.json'), '{ "type": "commonjs" }\n')
    // Also older versions.
    for (const old of await readdir(home())) if (old.startsWith(`${id}-`)) await rm(join(home(), old), { recursive: true, force: true })
    await rename(fresh, folder(id))
  } finally {
    await rm(fresh, { recursive: true, force: true })
  }
}

/** `python`: the one that runs the program, so its packages are there. */
export function startAdapter(wanted: unknown, python: string | null): ChildProcessWithoutNullStreams {
  const id = known(wanted)
  const dir = folder(id)
  const main = join(dir, DEBUGGERS[id].main)
  if (!existsSync(main)) throw new Error(`The ${DEBUGGERS[id].name} debugger is not installed.`)
  if (id === 'python') return startProgram(python ?? 'python', [dirname(main)], dir)
  // Electron is a Node too, so this needs none on the computer. The program itself does.
  return startProgram(process.execPath, [main, '0', '127.0.0.1'], dir, { ELECTRON_RUN_AS_NODE: '1' })
}

/** Python's debugger in the dev container, where it has to be installed. `wanted`: false once nobody waits for it. */
export async function adapterInside(inside: Inside, id: unknown, python: string | null, wanted: () => boolean): Promise<ChildProcessWithoutNullStreams> {
  // shortcut: js-debug listens on a port, which would be the container's; add a port into it if someone needs this
  if (known(id) !== 'python') throw new Error('JavaScript debugging is not available in a dev container yet.')
  const program = python?.startsWith('/') ? python : await findInside(inside, python ? [python] : ['python3', 'python'])
  if (!program) throw new Error(python ? `There is no ${python} in the container.` : 'Install Python in the container.')
  const { code } = await execProgram(program, ['-c', 'import debugpy.adapter'], inside.root, { inside })
  if (!wanted()) throw new Error('Stopped.')
  if (code !== 0) throw new Error(`Its debugger is missing in the container. Run this in a terminal: ${program} -m pip install debugpy`)
  return spawnServer(program, ['-m', 'debugpy.adapter'], inside.root, inside) as ChildProcessWithoutNullStreams
}
