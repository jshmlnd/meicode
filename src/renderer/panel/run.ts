import { useContainer } from '../container/state'
import { activeEditor } from '../editor/CodeView'
import { saveDoc } from '../editor/actions'
import { isDirty } from '../editor/models'
import { activeTab } from '../editor/tabs'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { useStore } from '../store'
import { toast } from '../ui/toast'
import { buildTask, inFolder, packageTasks, runnerFor, shellKind, type Task, vscodeTasks } from './tasks'
import { newTerminal, typeInTerminal } from './TerminalView'

const inContainer = () => useContainer.getState().inside !== null
const shell = () => (inContainer() ? 'posix' : shellKind(useStore.getState().settings?.['terminal.shell']))

function activeFile(): string | undefined {
  const tab = activeTab(useStore.getState().editor)
  return tab?.kind === 'file' ? tab.path : undefined
}

async function readText(path: string): Promise<string | null> {
  const content = await window.meicode.fs.read(path).catch(() => null)
  return content?.kind === 'text' ? content.text : null
}

async function listTasks(): Promise<Task[]> {
  const root = inContainer() ? await window.meicode.lsp.root() : useStore.getState().root!
  const names = (await window.meicode.fs.readDir('')).map((e) => e.name)
  const runner = names.includes('pnpm-lock.yaml') ? 'pnpm' : names.includes('yarn.lock') ? 'yarn' : names.some((n) => /^bun\.lockb?$/.test(n)) ? 'bun' : 'npm'
  const file = activeFile()
  const values = {
    workspaceFolder: root,
    ...(file && { relativeFile: file, file: inContainer() ? `${root}/${file}` : `${root}\\${file.replaceAll('/', '\\')}`, fileBasename: file.slice(file.lastIndexOf('/') + 1) })
  }
  const found: Task[] = []
  for (const [path, parse] of [
    ['.vscode/tasks.json', (text: string) => vscodeTasks(text, shell(), values, inContainer() ? 'linux' : 'windows')],
    ['package.json', (text: string) => packageTasks(text, runner, shell())]
  ] as const) {
    const text = await readText(path)
    try {
      if (text !== null) found.push(...parse(text))
    } catch (e) {
      toast(`Could not read ${path}`, { description: errorText(e) })
    }
  }
  return found
}

const start = (task: Task) => newTerminal(task.label, task.cwd ? inFolder(shell(), task.cwd, task.command) : task.command)

export async function runTask(): Promise<void> {
  if (!useStore.getState().root) return void toast('Open a folder first')
  const tasks = await listTasks()
  if (tasks.length === 0) return void toast('There are no tasks here', { description: 'Tasks are the scripts in package.json and the tasks in .vscode/tasks.json.' })
  pick('Run which task?', tasks.map((task) => ({ label: task.label, detail: task.label === task.command ? undefined : task.command, run: () => start(task) })))
}

export async function runBuildTask(): Promise<void> {
  if (!useStore.getState().root) return void toast('Open a folder first')
  const task = buildTask(await listTasks())
  if (task) start(task)
  else await runTask()
}

export async function runActiveFile(): Promise<void> {
  const path = activeFile()
  if (!path) return void toast('Open a file first')
  const command = runnerFor(shell(), path)
  if (!command) return void toast(`Meicode does not know how to run ${path.slice(path.lastIndexOf('/') + 1)}`)
  if (isDirty(path) && !(await saveDoc(path))) return
  newTerminal(`Run ${path.slice(path.lastIndexOf('/') + 1)}`, command)
}

/** The selection, or the line of the cursor. */
export function runSelection(): void {
  const ed = activeEditor()
  const model = ed?.getModel()
  const selection = ed?.getSelection()
  if (!model || !selection) return void toast('Open a file first')
  const text = selection.isEmpty() ? model.getLineContent(selection.startLineNumber) : model.getValueInRange(selection)
  if (text.trim()) typeInTerminal(text)
}
