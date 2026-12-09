// A stand-in for the Dev Containers CLI: `up` answers, `exec` runs the program on this computer with the container's paths mapped back.
import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { basename } from 'node:path'

const a = process.argv.slice(2)
const env = process.env
if (env.FAKE_DC_LOG) appendFileSync(env.FAKE_DC_LOG, JSON.stringify(a) + '\n')
const arg = (name) => a[a.indexOf(name) + 1]
const root = arg('--workspace-folder')
const workspace = `/workspaces/${basename(root ?? '')}`

if (a[0] === 'up') {
  if (env.FAKE_DC_MISSING_DOCKER) (console.error('Cannot connect to the Docker daemon at npipe:////./pipe/docker_engine'), process.exit(1))
  if (env.FAKE_DC_FAIL) (console.log(JSON.stringify({ outcome: 'error', message: env.FAKE_DC_FAIL })), process.exit(1))
  console.log(JSON.stringify({ outcome: 'success', containerId: 'abc', remoteWorkspaceFolder: workspace }))
  process.exit(0)
}

if (a[0] === 'exec') {
  const remote = {}
  for (let i = 0; i < a.length; i++) if (a[i] === '--remote-env') (([k, ...v]) => (remote[k] = v.join('=')))(a[i + 1].split('='))
  const [shell, c, script, cwd, program, ...args] = a.slice(a.indexOf('--') + 1)
  const programs = JSON.parse(env.FAKE_DC_PROGRAMS ?? '{}')
  if (script.startsWith('for n in')) {
    const found = [cwd, program, ...args].slice(1).find((n) => programs[n])
    if (!found) process.exit(127)
    console.log(programs[found])
    process.exit(0)
  }
  const host = (p) => (p.startsWith(workspace) ? root + p.slice(workspace.length).replaceAll('/', '\\') : p)
  const [file, ...rest] = program === 'sh' && args[1]?.includes('command -v bash') ? ['cmd.exe'] : program === 'sh' ? [env.FAKE_DC_SH, ...args] : /\.(mjs|cjs|js)$/.test(program) ? [process.execPath, program, ...args] : [program, ...args]
  const child = spawn(file, rest, { cwd: host(cwd), stdio: 'inherit', env: { ...env, ...remote, MEICODE_IN_CONTAINER: '1' } })
  const note = (text) => env.FAKE_DC_LOG && appendFileSync(env.FAKE_DC_LOG, text + '\n')
  child.on('error', (e) => (note('ERR ' + e.message + ' ' + file), process.exit(1)))
  child.on('exit', (code) => (note('EXIT ' + code), process.exit(code ?? 1)))
} else process.exit(2)
