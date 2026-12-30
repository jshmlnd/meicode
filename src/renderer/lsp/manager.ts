import type { IDisposable } from 'monaco-editor/editor/editor.api'
import type { WorkspaceEdit } from 'vscode-languageserver-protocol'
import { useContainer } from '../container/state'
import { toast } from '../ui/toast'
import { create } from 'zustand'
import { languageForPath } from '../../shared/languages'
import { type ServerId, type ServerInfo, SERVERS, serversFor } from '../../shared/servers'
import { onDocEvent, openDocs } from '../editor/models'
import { errorText } from '../errors'
import { useStore } from '../store'
import { Client } from './client'
import { docAt } from './docAt'

const RESTARTS = 3
const WITHIN = 3 * 60_000
const SETTLE = 2000

/** `seen`: a document with language features was opened. `trusted`: null until the owner was asked. `ready` goes up with every server that is. */
export const useLanguages = create<{ seen: boolean; trusted: boolean | null; ready: number }>()(() => ({
  seen: false, trusted: null, ready: 0
}))

const clients = new Map<ServerId, Client>()
const registered = new Map<ServerId, IDisposable>()
const starting = new Set<ServerId>()
const deaths = new Map<ServerId, number[]>()
/** What was missing and told about, in any window. */
const TOLD = 'languages.told'
const told = (): string[] => JSON.parse(localStorage.getItem(TOLD) ?? '[]') as string[]
let root = ''
let asking: Promise<void> | undefined
let missed: ReturnType<typeof setTimeout> | undefined

interface LspHooks {
  applyEdit(edit: WorkspaceEdit): Promise<boolean>
  register(client: Client): IDisposable
}
const hooks: LspHooks = { applyEdit: async () => false, register: () => ({ dispose() {} }) }
export const setLspHooks = (h: LspHooks): void => void Object.assign(hooks, h)

const log = (text: string) => useStore.getState().appendOutput('Languages', text)

/** The document's name for an address, or null outside the folder. */
export const toWorkspacePath = (uri: string): string | null => docAt(root, uri)

/** The running servers for this document. */
export const clientsFor = (doc: string): Client[] =>
  SERVERS.flatMap((s) => clients.get(s.id) ?? []).filter((c) => c.capabilities && c.handles(doc))

const wanted = (doc: string): ServerInfo[] => (doc.startsWith(':') ? [] : serversFor(languageForPath(doc)))

/** Starts what the document needs, if the repo is trusted. */
async function ensure(doc: string): Promise<void> {
  const infos = wanted(doc)
  if (infos.length === 0) return
  useLanguages.setState({ seen: true })
  asking ??= askOnce()
  await asking
  if (useLanguages.getState().trusted) await Promise.all(infos.map(start))
}

const question = () =>
  `Run language tools in ${root.split(/[\\/]/).pop() || root}? They run code from this folder, such as ESLint settings and plugins. Say yes only if you trust whoever wrote it.`

async function ask(): Promise<void> {
  const { lsp, workspace } = window.meicode
  await lsp.trust((await workspace.ask(question(), ['Trust', 'Not now'])) === 0)
}

async function askOnce(): Promise<void> {
  try {
    const { lsp } = window.meicode
    root = await lsp.root()
    useLanguages.setState({ trusted: await lsp.trusted() })
    if (useLanguages.getState().trusted === null) await ask()
  } catch (e) {
    log(errorText(e))
  }
}

async function start(info: ServerInfo): Promise<void> {
  const { id } = info
  if (clients.has(id) || starting.has(id) || recentDeaths(id).length > RESTARTS) return
  starting.add(id)
  try {
    const status = await window.meicode.lsp.start(id)
    const { inside } = useContainer.getState()
    const missing = `${inside ?? ''} ${info.install}`
    if (status === 'missing' && !told().includes(missing)) {
      localStorage.setItem(TOLD, JSON.stringify([...told(), missing]))
      toast(`${info.name} language features need a program. Install it ${inside ? 'in the container ' : ''}with: ${info.install}`)
    }
    if (status !== 'running') return
    const client = new Client(info, root, {
      send: (m) => window.meicode.lsp.send(id, m),
      applyEdit: (edit) => hooks.applyEdit(edit),
      showMessage: (text) => void toast(`${info.name}: ${text}`),
      log
    })
    client.onReady = () => {
      registered.set(id, hooks.register(client))
      useLanguages.setState((s) => ({ ready: s.ready + 1 }))
    }
    clients.set(id, client)
  } catch (e) {
    log(`${info.name}: ${errorText(e)}`)
  } finally {
    starting.delete(id)
  }
}

const recentDeaths = (id: ServerId) => (deaths.get(id) ?? []).filter((t) => t > Date.now() - WITHIN)

function drop(id: ServerId): void {
  registered.get(id)?.dispose()
  registered.delete(id)
  clients.get(id)?.dispose()
  clients.delete(id)
}

function onExit(id: ServerId, code: number | null): void {
  const info = SERVERS.find((s) => s.id === id)!
  log(`${info.name} stopped${code === null ? '' : ` with code ${code}`}.`)
  drop(id)
  deaths.set(id, [...recentDeaths(id), Date.now()])
  if (recentDeaths(id).length > RESTARTS) return void toast(`${info.name} keeps stopping. See Output.`)
  ensureAll()
}

const ensureAll = () => openDocs().forEach((d) => void ensure(d.doc))

async function restart(): Promise<void> {
  const ids = [...clients.keys()]
  ids.forEach(drop)
  await Promise.all(ids.map((id) => window.meicode.lsp.stop(id)))
  ensureAll()
}

/** By hand: what keeps stopping gets another chance, and what is missing is told again. */
export async function restartServers(): Promise<void> {
  deaths.clear()
  localStorage.removeItem(TOLD)
  await restart()
}

/** The status bar's button. */
export async function toggleLanguages(): Promise<void> {
  if (useLanguages.getState().trusted) await window.meicode.lsp.trust(false)
  else await ask()
}

export function connectLanguages(): () => void {
  const { lsp, fs } = window.meicode
  const stops = [
    onDocEvent((e) => e.type === 'open' && void ensure(e.doc)),
    lsp.onMessage((id, message) => clients.get(id)?.receive(message)),
    lsp.onExit(onExit),
    lsp.onTrust((trusted) => {
      useLanguages.setState({ trusted })
      if (trusted) ensureAll()
      else [...clients.keys()].forEach(drop)
    }),
    fs.onEvent((events) => {
      clients.forEach((c) => c.filesChanged(events))
      // Changes were missed, and servers would go on with what was there before.
      if (!events.some((e) => e.path === '')) return
      clearTimeout(missed)
      missed = setTimeout(() => void restart(), SETTLE)
    })
  ]
  return () => stops.forEach((stop) => stop())
}
