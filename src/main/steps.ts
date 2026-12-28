import { join } from 'node:path'
import type { IPty } from '@lydell/node-pty'
import type { GitFileStatus } from '../shared/api'
import type { Step } from '../shared/workflow'
import { openTerminal } from './pty'
import { spawnPty } from './spawn'
import { send, type WindowContext } from './windows'

export interface StepsResult {
  outcome: 'ok' | 'cancelled' | { failed: string }
  warnings: string[]
}

/** Runs steps in order. A required one that fails ends it; any other only warns. */
export async function runSteps(steps: Step[], run: (command: string) => Promise<number | 'cancelled'>): Promise<StepsResult> {
  const warnings: string[] = []
  for (const step of steps) {
    const code = await run(step.run)
    if (code === 'cancelled') return { outcome: 'cancelled', warnings }
    if (code === 0) continue
    const failed = `${step.run} (exit code ${code})`
    if (step.required) return { outcome: { failed }, warnings }
    warnings.push(failed)
  }
  return { outcome: 'ok', warnings }
}

/** Files that were completely staged and that a step then changed, such as a formatter. */
export function restage(before: GitFileStatus[], after: GitFileStatus[]): string[] {
  const staged = new Set(before.filter((f) => !'.?U'.includes(f.index) && f.worktree === '.').map((f) => f.path))
  return after.filter((f) => f.worktree === 'M' && staged.has(f.path)).map((f) => f.path)
}

const running = new Map<WindowContext, () => void>()
export const cancelSteps = (ctx: WindowContext): void => running.get(ctx)?.()

/** Runs steps one after another in a terminal of their own; `afterStep` runs after each one that was not cancelled. */
export async function runInTerminal(
  ctx: WindowContext,
  cwd: string,
  steps: Step[],
  afterStep: () => Promise<void>
): Promise<StepsResult> {
  if (running.has(ctx)) throw new Error('Steps are already running.')
  let pty: IPty | undefined
  let size = { cols: 80, rows: 24 }
  let cancelled = false
  let interrupted = false
  const cancel = () => {
    if (cancelled) return
    cancelled = true
    pty?.kill()
  }
  // A closing window kills the program itself; that must not count as a step that merely failed.
  const onWindowGone = () => void (cancelled = true)
  running.set(ctx, cancel)
  ctx.disposers.push(onWindowGone)
  const terminal = openTerminal(ctx, {
    write: (data) => {
      // Ctrl+C: programs end with all kinds of codes after it, 0 included.
      if (data.includes('\x03')) interrupted = true
      pty?.write(data)
    },
    resize: (cols, rows) => {
      size = { cols, rows }
      pty?.resize(cols, rows)
    },
    kill: cancel
  })
  const run = (command: string) =>
    new Promise<number | 'cancelled'>((done, fail) => {
      if (cancelled) return done('cancelled')
      if (ctx.container) {
        terminal.print(`> ${command}\r\n`)
        const child = spawnPty(ctx, { shell: 'sh', args: ['-c', command], cwd, ...size })
        return watch(child, done, fail)
      }
      const shell = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'cmd.exe')
      // Windows clears the screen for a new program, so the program itself must print the command. Delayed
      // expansion (!) keeps the command's quotes and & from being read by the outer cmd.
      const args = `/d /v:on /s /c "echo ^> !MEICODE_STEP!&"${shell}" /d /v:off /s /c "!MEICODE_STEP!""`
      // Without the second one, a node.bat in the repo would run as the approved "node".
      const env = { MEICODE_STEP: command, NoDefaultCurrentDirectoryInExePath: '1' }
      watch(spawnPty(ctx, { shell, args, cwd, env, ...size }), done, fail)
    })
  const watch = (child: ReturnType<typeof spawnPty>, done: (code: number | 'cancelled') => void, fail: (e: unknown) => void) => {
    pty = child
    child.onData((data) => terminal.print(data))
    child.onExit(({ exitCode }) => {
      pty = undefined
      if (cancelled || interrupted) return done('cancelled')
      terminal.print(`\r\n\x1b[2mexit code ${exitCode}\x1b[0m\r\n`)
      afterStep().then(() => done(exitCode), fail)
    })
  }
  try {
    send(ctx, 'workflow:run', terminal.id)
    return await runSteps(steps, run)
  } finally {
    running.delete(ctx)
    ctx.disposers = ctx.disposers.filter((d) => d !== onWindowGone)
    terminal.end()
  }
}
