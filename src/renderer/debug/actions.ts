import { toast } from 'zjkm-ui/toaster'
import { create } from 'zustand'
import { defaultLaunch, type Launch, readLaunch } from '../../shared/launch'
import { openText, saveDoc } from '../editor/actions'
import { dirtyKeys } from '../editor/models'
import { activeTab } from '../editor/tabs'
import { errorText } from '../errors'
import { useStore } from '../store'
import { loadBreakpoints, toggle } from './breakpoints'
import { editBreakpoint } from './marks'
import { connectDebug, pause, restartDebug, resume, setWatches, startDebug, step, stopDebug } from './session'
import { useDebug } from './state'

const LAUNCH = '.vscode/launch.json'

interface Configs {
  launches: Launch[]
  problems: string[]
  selected: string | null
}
export const useConfigs = create<Configs>()(() => ({ launches: [], problems: [], selected: null }))

async function readConfigs(): Promise<void> {
  const content = await window.meicode.fs.read(LAUNCH).catch(() => null)
  const read = content?.kind === 'text' ? readLaunch(content.text) : { launches: [], problems: [] }
  useConfigs.setState(({ selected }) => ({ ...read, selected: read.launches.some((l) => l.name === selected) ? selected : (read.launches[0]?.name ?? null) }))
}

const activeFile = (): string | null => {
  const tab = activeTab(useStore.getState().editor)
  return tab && 'path' in tab && tab.kind !== 'workflow' ? tab.path : null
}

/** What Start would run: the chosen configuration, or the active file. */
export function chosen(): Launch | null {
  const { launches, selected } = useConfigs.getState()
  const file = activeFile()
  return launches.find((l) => l.name === selected) ?? (file ? defaultLaunch(file) : null)
}

let asking = false

export async function start(again = false): Promise<void> {
  // A second F5 while the first is still asking or saving.
  if (asking) return
  const launch = chosen()
  if (!useStore.getState().root) return void toast('Open a folder first.')
  if (!again && !launch) return void toast('Open a JavaScript, TypeScript or Python file, or add .vscode/launch.json.')
  const { workspace, lsp } = window.meicode
  asking = true
  try {
    if ((await lsp.trusted()) !== true) {
      const question = "Debugging runs this folder's code. Trust this folder?"
      if ((await workspace.ask(question, ['Trust and Debug', 'Cancel'])) !== 0) return
      await lsp.trust(true)
    }
    if (!again && launch!.preLaunchTask) {
      const question = `"${launch!.name}" runs the task "${launch!.preLaunchTask}" first, which meicode cannot do. Start anyway?`
      if ((await workspace.ask(question, ['Start Anyway', 'Cancel'])) !== 0) return
    }
    for (const doc of dirtyKeys().filter((d) => !d.startsWith(':'))) await saveDoc(doc)
    useStore.getState().showSideView('debug')
    useStore.getState().showPanel('debug')
    asking = false
    if (again) await restartDebug()
    else await startDebug(launch!, activeFile())
  } catch (e) {
    toast('Could not start debugging', { description: errorText(e) })
  } finally {
    asking = false
  }
}

export const startOrContinue = (): void => {
  const { status } = useDebug.getState()
  if (status === 'off') void start()
  else if (status === 'stopped') resume()
}

/** For the active file's line with the cursor. */
function atCursor(run: (path: string, line: number) => void): void {
  const file = activeFile()
  const line = useStore.getState().cursor?.line
  if (file && line) run(file, line)
}

const running = () => useDebug.getState().status !== 'off'
const started = () => running() && useDebug.getState().status !== 'starting'

export const DEBUG_COMMANDS = [
  { id: 'debug.start', title: 'Debug: Start or Continue', keybinding: 'F5', run: startOrContinue },
  { id: 'debug.stop', title: 'Debug: Stop', keybinding: 'Shift+F5', when: running, run: () => void stopDebug() },
  { id: 'debug.restart', title: 'Debug: Restart', keybinding: 'Ctrl+Shift+F5', when: started, run: () => void start(true) },
  { id: 'debug.pause', title: 'Debug: Pause', keybinding: 'F6', when: running, run: pause },
  { id: 'debug.over', title: 'Debug: Step Over', keybinding: 'F10', when: running, run: () => step('over') },
  { id: 'debug.into', title: 'Debug: Step Into', keybinding: 'F11', when: running, run: () => step('in') },
  { id: 'debug.out', title: 'Debug: Step Out', keybinding: 'Shift+F11', when: running, run: () => step('out') },
  { id: 'debug.breakpoint', title: 'Debug: Toggle Breakpoint', keybinding: 'F9', run: () => atCursor(toggle) },
  { id: 'debug.editBreakpoint', title: 'Debug: Edit Breakpoint on This Line…', run: () => atCursor(editBreakpoint) }
]

/** The stopped line is shown, in the tab it is already open in. */
function reveal(at: { path: string; line: number }): void {
  const open = useStore.getState().editor.groups.flatMap((g) => g.tabs).find((t) => t.kind === 'file' && t.path.toLowerCase() === at.path.toLowerCase())
  openText({ kind: 'file', path: open?.kind === 'file' ? open.path : at.path }, { line: at.line, column: 1 })
}

export function connectDebugger(): () => void {
  const load = async () => {
    const root = useStore.getState().root
    if (!root) return
    const real = await window.meicode.lsp.root()
    loadBreakpoints(real)
    try {
      const watches = JSON.parse(localStorage.getItem(`meicode.watches:${real.toLowerCase()}`) ?? '[]') as string[]
      setWatches(watches.filter((w) => typeof w === 'string'))
    } catch {
      // Start with none.
    }
    await readConfigs()
  }
  void load()
  const stops = [
    connectDebug(),
    useStore.subscribe((s, before) => {
      if (s.root !== before.root) void load()
    }),
    window.meicode.fs.onEvent((events) => {
      if (events.some((e) => e.path === '' || e.path === '.vscode' || e.path === LAUNCH)) void readConfigs()
    }),
    useDebug.subscribe((s, before) => {
      if (s.at && s.at !== before.at) reveal(s.at)
    })
  ]
  return () => stops.forEach((stop) => stop())
}
