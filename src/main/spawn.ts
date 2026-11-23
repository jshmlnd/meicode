// Every process meicode starts is created here; M11 routes spawnPty into dev containers.
import { execFile } from 'node:child_process'

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}

/** Runs a program on this computer and collects its output. A failure resolves; it never rejects. */
export function execHost(
  cmd: string,
  args: string[],
  opts: { cwd: string; input?: string; env?: Record<string, string> }
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', ...opts.env }
    const child = execFile(
      cmd,
      args,
      { cwd: opts.cwd, env, windowsHide: true, maxBuffer: 256 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0
        resolve({ code, stdout, stderr: stderr || (error && typeof error.code !== 'number' ? error.message : '') })
      }
    )
    // The program may exit before reading its input; that is not our failure.
    child.stdin?.on('error', () => {})
    child.stdin?.end(opts.input ?? '')
  })
}
