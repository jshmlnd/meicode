import { expect, test } from 'vitest'
import { parseJsonc } from '../../shared/jsonc'
import { buildTask, inFolder, packageTasks, quote, runnerFor, shellKind, vscodeTasks } from './tasks'

test('JSON with comments and trailing commas', () => {
  expect(parseJsonc('\uFEFF{ // a\n "u": "http://x/*y*/,}", /* b */ "l": [1, 2, // c\n ], }')).toEqual({ u: 'http://x/*y*/,}', l: [1, 2] })
  expect(() => parseJsonc('{oops')).toThrow()
})

test.each([
  [null, 'powershell'], ['pwsh.exe', 'powershell'], ['C:\\Program Files\\Git\\bin\\bash.exe', 'posix'], ['cmd.exe', 'cmd'], ['/bin/zsh', 'posix']
])('%s is %s', (setting, kind) => expect(shellKind(setting)).toBe(kind))

test('a file name never becomes a command', () => {
  expect(runnerFor('powershell', 'src/a.ts')).toBe('node ./src/a.ts')
  expect(runnerFor('powershell', "$(calc) it's.py")).toBe("python './$(calc) it''s.py'")
  expect(runnerFor('powershell', 'a’;calc;’.py')).toBe('python \'./a’’;calc;’’.py\'')
  expect(runnerFor('posix', "$(calc) it's.py")).toBe("python './$(calc) it'\\''s.py'")
  expect(runnerFor('powershell', '-e.js')).toBe('node ./-e.js')
  expect(runnerFor('powershell', 'x/a&b.bat')).toBe("& './x/a&b.bat'")
  expect(runnerFor('cmd', 'x/a&b.bat')).toBe('".\\x\\a&b.bat"')
  expect(runnerFor('powershell', 'a.ps1')).toBe('& ./a.ps1')
  expect([runnerFor('posix', 'a.txt'), runnerFor('posix', 'Makefile')]).toEqual([null, null])
  expect(inFolder('powershell', 'C:\\a b', 'x')).toBe("cd 'C:\\a b'; x")
  expect(quote('posix', 'C:\\a')).toBe("'C:\\a'")
})

test('scripts of package.json', () => {
  expect(packageTasks('{"scripts":{"dev":"x","build":"y","a;b":"z"}}', 'pnpm', 'powershell')).toEqual([
    { label: 'pnpm run dev', command: 'pnpm run dev' },
    { label: 'pnpm run build', command: 'pnpm run build', build: 'yes' },
    { label: 'pnpm run a;b', command: "pnpm run 'a;b'" }
  ])
  expect(packageTasks('[]', 'npm', 'cmd')).toEqual([])
})

test('tasks of tasks.json', () => {
  const text = `{ "tasks": [
    { "label": "all", "command": "make", "args": ["\${workspaceFolder}/a b", { "value": "x" }], "group": { "kind": "build", "isDefault": true } },
    { "type": "npm", "script": "lint" },
    { "label": "win", "command": "ls", "windows": { "command": "dir" }, "options": { "cwd": "\${workspaceFolder}/sub" } },
    { "label": "both", "dependsOn": ["all"] }, 5
  ] }`
  const tasks = vscodeTasks(text, 'powershell', { workspaceFolder: 'C:/w' })
  expect(tasks).toEqual([
    { label: 'all', command: "make 'C:/w/a b' x", build: 'default' },
    { label: 'npm run lint', command: 'npm run lint' },
    { label: 'win', command: 'dir', cwd: 'C:/w/sub' }
  ])
  expect(vscodeTasks(text, 'posix', { workspaceFolder: '/workspaces/w' }, 'linux')[2]).toEqual({ label: 'win', command: 'ls', cwd: '/workspaces/w/sub' })
  expect(buildTask(tasks)?.label).toBe('all')
  expect(buildTask([{ label: 'a', command: 'a', build: 'yes' }, { label: 'b', command: 'b', build: 'yes' }])).toBeUndefined()
})
