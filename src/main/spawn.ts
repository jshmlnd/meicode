// Every process meicode starts is created here. In a dev container window each of them runs inside it.
import { type ChildProcess, type ChildProcessWithoutNullStreams, execFile, spawn as start } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { type IPty, spawn } from '@lydell/node-pty'
import { execCommand, type Inside, toInside } from '../shared/container'
import type { WindowContext } from './windows'

// Windows looks for programs in the current folder first, so a git.exe inside an opened repo would run as ours.
process.env['NoDefaultCurrentDirectoryInExePath'] = '1'

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}

/** Runs a program on this computer and collects its output. A failure resolves; it never rejects. */
export function execHost(
  cmd: string,
  args: string[],
  opts: { cwd: string; input?: string; env?: Record<string, string>; maxBuffer?: number; encoding?: BufferEncoding; windowsVerbatimArguments?: boolean; onStart?: (child: ChildProcess) => void }
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', ...opts.env }
    const child = execFile(
      cmd,
      args,
      { cwd: opts.cwd, env, windowsHide: true, encoding: opts.encoding ?? 'utf8', windowsVerbatimArguments: opts.windowsVerbatimArguments, maxBuffer: opts.maxBuffer ?? 256 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0
        resolve({ code, stdout, stderr: stderr || (error && typeof error.code !== 'number' ? error.message : '') })
      }
    )
    opts.onStart?.(child)
    // The program may exit before reading its input; that is not our failure.
    child.stdin?.on('error', () => {})
    child.stdin?.end(opts.input ?? '')
  })
}

/** Starts a program that meicode talks to. What it starts itself keeps Windows' normal behavior. */
export function startProgram(cmd: string, args: string[], cwd: string, more: Record<string, string> = {}): ChildProcessWithoutNullStreams {
  const { NoDefaultCurrentDirectoryInExePath: _, ...env } = process.env
  return start(cmd, args, { cwd, env: { ...env, ...more }, windowsHide: true })
}

/** Like execHost, for a program found on the path or in the repo. */
export function execProgram(
  program: string,
  args: string[],
  cwd: string,
  opts: { input?: string; onStart?: (child: ChildProcess) => void; inside?: Inside } = {}
): Promise<ExecResult> {
  const { inside, ...rest } = opts
  const { file, args: all, env, windowsVerbatimArguments } = command(program, args, cwd, inside)
  return execHost(file, all, { cwd, env, windowsVerbatimArguments, ...rest })
}

/** Ends a program and everything it started: git leaves the actual network work to a child of its own. */
export function killTree(child: ChildProcess): void {
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {})
  else child.kill()
}

/** lstat, because Store-installed programs are links that stat cannot follow. */
export const isOnPath = (exe: string): boolean =>
  (process.env['PATH'] ?? '')
    .split(delimiter)
    .some((dir) => dir !== '' && lstatSync(join(dir, exe), { throwIfNoEntry: false }) !== undefined)

export const defaultShell = (setting: string | null, onPath: (exe: string) => boolean): string =>
  setting ?? (onPath('pwsh.exe') ? 'pwsh.exe' : 'powershell.exe')

const HEAD = 1024 * 1024
const TAIL = 1024 * 1024

// The text travels in a variable: no quoting can change it, and virus scanners distrust encoded commands.
// Whether the last line worked is only known inside the block.
const SCRIPT = `
$ProgressPreference = 'SilentlyContinue'
$OutputEncoding = [Console]::OutputEncoding = [Text.Encoding]::UTF8
. ([scriptblock]::Create($env:MEICODE_COMMAND + "\`n\`n\`$meicodeOk = \`$?"))
if ($LASTEXITCODE) { exit $LASTEXITCODE }
if (-not $meicodeOk) { exit 1 }`

/** Runs a PowerShell command without a window. The code is null if it had to be ended. */
export function runShell(
  cwd: string,
  text: string,
  signal: AbortSignal,
  inside?: Inside
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    // In a container the command is run by sh, as one argument.
    const run = inside
      ? command('sh', ['-c', text], cwd, inside)
      : { file: defaultShell(null, isOnPath), args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', SCRIPT], env: { MEICODE_COMMAND: text }, windowsVerbatimArguments: undefined }
    const child = start(run.file, run.args, { cwd, env: { ...process.env, ...run.env }, windowsVerbatimArguments: run.windowsVerbatimArguments, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const head: Buffer[] = []
    const tail: Buffer[] = []
    let [headSize, tailSize] = [0, 0]
    const collect = (chunk: Buffer) => {
      if (headSize < HEAD) {
        head.push(chunk)
        headSize += chunk.length
        return
      }
      tail.push(chunk)
      tailSize += chunk.length
      while (tailSize - tail[0]!.length > TAIL) tailSize -= tail.shift()!.length
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    const end = () => {
      killTree(child)
      // Whatever happens, the agent must not wait forever.
      setTimeout(() => done(null), 10_000).unref()
    }
    const done = (code: number | null) => {
      signal.removeEventListener('abort', end)
      child.stdout.destroy()
      child.stderr.destroy()
      resolve({ code: signal.aborted ? null : code, output: Buffer.concat([...head, ...tail]).toString() })
    }
    child.on('error', (e) => {
      collect(Buffer.from(e.message))
      done(1)
    })
    child.on('close', (code) => done(code ?? 1))
    // A program it left running may hold the output open.
    child.on('exit', (code) => setTimeout(() => done(code ?? 1), 1000).unref())
    signal.addEventListener('abort', end)
    if (signal.aborted) end()
  })
}

/** A .cmd runs through cmd, which would read a % in a name; so the arguments travel in variables. */
function launcher(
  program: string,
  args: string[]
): { file: string; args: string[]; env?: Record<string, string>; windowsVerbatimArguments?: boolean } {
  if (!program.toLowerCase().endsWith('.cmd')) return { file: program, args }
  const cmd = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'cmd.exe')
  const all = ['MEICODE_PROGRAM', ...args.map((_, i) => `MEICODE_ARG${i}`)]
  const values = [program, ...args]
  return {
    file: cmd,
    args: ['/d', '/v:off', '/s', '/c', `"${all.map((name) => `"%${name}%"`).join(' ')}"`],
    env: Object.fromEntries(all.map((name, i) => [name, values[i]!])),
    windowsVerbatimArguments: true
  }
}

/** Where a command runs in a container window: the folder it names is one the container knows. */
export const insideCwd = (inside: Inside, cwd?: string): string =>
  !cwd ? inside.workspace : cwd.startsWith('/') ? cwd : (toInside(inside, cwd) ?? inside.workspace)

/** A JavaScript program, run by the node inside this app: no .cmd shim reads its arguments, which hold quotes. */
export const viaNode = (script: string, args: string[]): { file: string; args: string[]; env: Record<string, string>; windowsVerbatimArguments?: boolean } => ({
  file: process.execPath,
  args: [script, ...args],
  env: { ELECTRON_RUN_AS_NODE: '1' }
})

/** The command line that starts the program here, or inside the container. */
function command(program: string, args: string[], cwd: string, inside?: Inside) {
  if (!inside) return program.endsWith('.js') ? viaNode(program, args) : launcher(program, args)
  const run = execCommand(inside, program, args, { cwd: insideCwd(inside, cwd) })
  return viaNode(run.file, run.args)
}

/** A program that talks over its input and output. */
export function spawnServer(program: string, args: string[], cwd: string, inside?: Inside): ChildProcess {
  const { file, args: all, env, windowsVerbatimArguments } = command(program, args, cwd, inside)
  return start(file, all, { cwd, env: { ...process.env, ...env }, windowsVerbatimArguments, windowsHide: true, stdio: 'pipe' })
}

export function spawnPty(
  ctx: Pick<WindowContext, 'root' | 'disposers' | 'container'>,
  opts: { shell: string; args?: string | string[]; cwd?: string; env?: Record<string, string | null>; cols: number; rows: number }
): IPty {
  // The user's own shell keeps Windows' normal behavior.
  const { NoDefaultCurrentDirectoryInExePath: _, ...env } = process.env as Record<string, string>
  const inside = ctx.container
  // In a container the shell and its arguments are the program to run there; its variables go in with it.
  const run = inside
    ? (() => {
        const c = execCommand(inside, opts.shell, [opts.args ?? []].flat(), { cwd: insideCwd(inside, opts.cwd), env: opts.env })
        // A terminal needs a console program: this app's own exe has none, so node from the path runs the CLI.
        const node = (process.env['PATH'] ?? '').split(delimiter).filter(isAbsolute).map((d) => join(d, 'node.exe')).find((f) => existsSync(f))
        if (!node) throw new Error('Install Node.js to open a terminal in a dev container.')
        return { file: node, args: [c.file, ...c.args], env: {} as Record<string, string> }
      })()
    : { file: opts.shell, args: opts.args ?? [], env: opts.env }
  const pty = spawn(run.file, run.args, {
    name: 'xterm-256color',
    cwd: (inside ? ctx.root : opts.cwd) ?? ctx.root ?? homedir(),
    cols: opts.cols,
    rows: opts.rows,
    // Null takes a variable away.
    env: Object.fromEntries(Object.entries({ ...env, ...(inside ? run.env : opts.env) }).filter(([, value]) => value !== null)) as Record<string, string>
  })
  let alive = true
  pty.onExit(() => (alive = false))
  ctx.disposers.push(() => alive && pty.kill())
  return pty
}
