import { create } from 'zustand'
import type { Breakpoints, DebugEvent, DebuggerId, DebugStep, StackFrame, Variable } from '../../shared/api'
import { useContainer } from '../container/state'
import { activeEditor } from '../editor/CodeView'
import { open, saveDoc } from '../editor/actions'
import { isDirty } from '../editor/models'
import { activeTab } from '../editor/tabs'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { useStore } from '../store'
import { toast } from '../ui/toast'
import { type Launch, launchConfigs, launchFile } from './config'

/** A piece of the console; short texts of one kind are joined. */
interface LogPart { id: number; text: string; kind: 'out' | 'error' | 'asked' }

export interface DebugState {
  status: 'idle' | 'starting' | 'running' | 'paused'
  /** Where it stopped. */
  session: number
  thread: number
  reason: string
  frames: StackFrame[]
  frame: StackFrame | null
  scopes: Variable[]
  /** What is inside a variable, by its ref. */
  inside: Record<number, Variable[]>
  /** The open rows of the variables, which stay open while stepping. */
  opened: ReadonlySet<string>
  log: LogPart[]
  breakpoints: Breakpoints
}

const NOWHERE = { frames: [], frame: null, scopes: [], inside: {}, reason: '' }
const PART = 10_000
const MAX_PARTS = 40
const MAX_TEXT = 100_000

export const useDebug = create<DebugState>()(() => ({ status: 'idle', session: 0, thread: 0, ...NOWHERE, opened: new Set(), log: [], breakpoints: {} }))
const { getState: get, setState: set } = useDebug

const problem = (title: string) => (e: unknown) => void toast(title, { description: errorText(e) })
/** Without the codes that color text in a terminal. */
// eslint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replaceAll('\r\n', '\n')

let parts = 0
let unwritten: LogPart[] = []
let writing: ReturnType<typeof setTimeout> | undefined
function join(log: LogPart[], { id, text, kind }: LogPart): LogPart[] {
  const end = log.at(-1)
  return end?.kind === kind && end.text.length < PART ? log.with(-1, { ...end, text: end.text + text }) : [...log, { id, text, kind }].slice(-MAX_PARTS)
}
/** Shown a few times a second: a program prints faster than a page can draw. */
export function write(text: string, kind: LogPart['kind']): void {
  const short = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}… (${text.length - MAX_TEXT} more characters)\n` : text
  unwritten = join(unwritten, { id: ++parts, text: plain(short), kind })
  writing ??= setTimeout(() => {
    writing = undefined
    const log = unwritten.reduce(join, get().log)
    unwritten = []
    set({ log })
  }, 50)
}

let last: Launch | undefined
/** Goes up with every start and stop: the failure of a program that was stopped is no news. */
let run = 0
/** Goes up with every stop, step and choice of a frame: an answer to an older question is dropped. */
let turn = 0

export function onDebugEvent(e: DebugEvent): void {
  if (e.type === 'output') return write(e.text, e.error ? 'error' : 'out')
  if (e.type === 'ended') {
    turn++
    return set({ status: 'idle', ...NOWHERE })
  }
  if (e.type === 'stopped') return void stopped(e)
  if (e.session === get().session) resumed()
}

function resumed(): void {
  if (get().status !== 'paused') return
  const now = ++turn
  set({ status: 'running' })
  // A step is over at once; what is shown should not blink for it.
  setTimeout(() => now === turn && set(NOWHERE), 200)
}

async function stopped({ session, thread, reason, text }: Extract<DebugEvent, { type: 'stopped' }>): Promise<void> {
  const now = ++turn
  try {
    const frames = await window.meicode.debug.stack(session, thread)
    if (now !== turn) return
    set({ status: 'paused', session, thread, reason: reason === 'exception' ? text || 'Exception' : '', frames, scopes: [], inside: {} })
    const places = frames.filter((f) => !f.label)
    const frame = places.find((f) => f.path !== null) ?? places[0]
    if (frame) await chooseFrame(frame)
  } catch (e) {
    if (now === turn) problem('Could not read where the program stopped')(e)
  }
}

export async function chooseFrame(frame: StackFrame): Promise<void> {
  const now = ++turn
  set({ frame })
  if (frame.path !== null) open({ kind: 'file', path: frame.path }, { line: frame.line, column: frame.column })
  const scopes = await window.meicode.debug.scopes(get().session, frame.id)
  if (now !== turn) return
  const first = scopes[0]
  set((s) => ({ scopes, inside: {}, opened: first ? new Set([...s.opened, first.name]) : s.opened }))
}

const loading = new Set<string>()
export async function loadInside(ref: number): Promise<void> {
  const [now, { session }] = [turn, get()]
  const key = `${now} ${ref}`
  if (loading.has(key)) return
  loading.add(key)
  const found = await window.meicode.debug.variables(session, ref).catch((e: unknown): Variable[] => [{ name: '', value: errorText(e), ref: 0 }])
  loading.delete(key)
  if (now === turn) set((s) => ({ inside: { ...s.inside, [ref]: found } }))
}

export async function step(kind: DebugStep): Promise<void> {
  const { status, session, thread } = get()
  if (kind === 'pause' ? status !== 'running' : status !== 'paused') return
  if (kind !== 'pause') resumed()
  await window.meicode.debug.step(kind, session, thread).catch(problem('The debugger refused'))
}

export async function evaluate(text: string): Promise<void> {
  const { session, frame } = get()
  write(`> ${text}\n`, 'asked')
  try {
    write(`${(await window.meicode.debug.evaluate(session, text, frame?.id)).value}\n`, 'out')
  } catch (e) {
    write(`${errorText(e)}\n`, 'error')
  }
}

/** F5: goes on if the program is paused. */
export async function startDebugging(): Promise<void> {
  if (get().status === 'paused') return step('continue')
  if (get().status !== 'idle') return
  if (!useStore.getState().root) return void toast('Open a folder first')
  const tab = activeTab(useStore.getState().editor)
  const file = tab?.kind === 'file' ? tab.path : undefined
  const content = await window.meicode.fs.read('.vscode/launch.json').catch(() => null)
  let choices: Launch[] = []
  try {
    if (content?.kind === 'text') choices = launchConfigs(content.text, file, useContainer.getState().inside ? 'linux' : 'windows')
  } catch (e) {
    problem('Could not read .vscode/launch.json')(e)
  }
  const own = file ? launchFile(file) : null
  if (own) choices.push(own)
  if (choices.length === 0) {
    return void toast('There is nothing to debug here', { description: 'Open a JavaScript, TypeScript or Python file, or add a node or python configuration to .vscode/launch.json.' })
  }
  if (choices.length === 1) return launch(choices[0]!)
  pick('Debug what?', choices.map((c) => ({ label: c.name, detail: c === own ? 'The open file' : 'launch.json', run: () => void launch(c) })))
}

async function launch(what: Launch): Promise<void> {
  const { debug } = window.meicode
  const info = (await debug.list()).find((d) => d.id === what.debugger)!
  // In a container it is the container's own.
  if (!info.installed && !useContainer.getState().inside) {
    return pick(`${what.name} needs the ${info.name} debugger`, [
      { label: 'Download and Start', detail: `${size(info.bytes)}, ${info.detail}`, run: () => void install(info.id, info.name).then((ok) => (ok ? launch(what) : undefined)) }
    ])
  }
  const tab = activeTab(useStore.getState().editor)
  if (tab?.kind === 'file' && isDirty(tab.path) && !(await saveDoc(tab.path))) return
  if (get().status !== 'idle') return
  last = what
  const mine = ++run
  turn++
  unwritten = []
  set({ status: 'starting', ...NOWHERE, log: [] })
  useStore.getState().showSideView('debug')
  useStore.getState().showPanel('debug')
  try {
    const started = debug.start(what.debugger, what.config, get().breakpoints)
    if (what.before) write(`Meicode does not run preLaunchTask (${what.before}). Run it yourself if the program needs it.\n`, 'error')
    await started
    if (get().status === 'starting') set({ status: 'running' })
  } catch (e) {
    if (mine !== run) return
    set({ status: 'idle' })
    write(`${errorText(e)}\n`, 'error')
    problem(`Could not debug ${what.name}`)(e)
  }
}

export function stopDebugging(): Promise<void> {
  run++
  return window.meicode.debug.stop().catch(problem('Could not stop'))
}

export async function restartDebugging(): Promise<void> {
  if (get().status === 'idle' || !last) return
  await stopDebugging()
  await launch(last)
}

const size = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`

async function install(id: DebuggerId, name: string): Promise<boolean> {
  toast(`Downloading the ${name} debugger…`)
  try {
    await window.meicode.debug.install(id)
    toast(`The ${name} debugger is ready`)
    return true
  } catch (e) {
    problem(`Could not install the ${name} debugger`)(e)
    return false
  }
}

export async function installDebuggers(): Promise<void> {
  const list = await window.meicode.debug.list()
  pick('Install which debugger?', list.map((d) => ({
    label: d.name,
    detail: d.installed ? `Installed, ${d.version}` : `${size(d.bytes)}, ${d.detail}`,
    run: () => void (d.installed ? toast(`The ${d.name} debugger is already installed`) : install(d.id, d.name))
  })))
}

const storeKey = () => `breakpoints:${useStore.getState().root}`

export function loadBreakpoints(): void {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storeKey()) ?? '{}')
    if (typeof saved === 'object' && saved !== null) set({ breakpoints: saved as Breakpoints })
  } catch {
    // Damaged; starting with none is fine.
  }
}

/** `tell`: also the running debugger. Not after an edit: it still runs the old text. */
export function setBreakpoints(path: string, lines: number[], tell = true): void {
  set((s) => {
    const { [path]: _, ...rest } = s.breakpoints
    return { breakpoints: lines.length ? { ...rest, [path]: lines } : rest }
  })
  localStorage.setItem(storeKey(), JSON.stringify(get().breakpoints))
  if (tell && get().status !== 'idle') window.meicode.debug.setBreakpoints(path, lines).catch(problem('Could not set the breakpoint'))
}

export function toggleBreakpoint(path: string, line: number): void {
  const lines = get().breakpoints[path] ?? []
  setBreakpoints(path, lines.includes(line) ? lines.filter((l) => l !== line) : [...lines, line].sort((a, b) => a - b))
}

/** F9 */
export function toggleHere(): void {
  const tab = activeTab(useStore.getState().editor)
  const line = activeEditor()?.getPosition()?.lineNumber
  if (tab?.kind === 'file' && line) toggleBreakpoint(tab.path, line)
}
