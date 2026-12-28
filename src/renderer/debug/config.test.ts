import { expect, test } from 'vitest'
import { launchConfigs, launchFile, moveLines } from './config'

test('files meicode can debug by themselves', () => {
  expect(launchFile('src/a.TS')).toEqual({ name: 'a.TS', debugger: 'js', config: { program: '${workspaceFolder}/src/a.TS' } })
  expect(launchFile('b.py')?.debugger).toBe('python')
  expect(['a.tsx', 'a.txt', 'Makefile', 'a.constructor'].map(launchFile)).toEqual([null, null, null, null])
})

test('launch.json, with the open file filled in', () => {
  const text = `{ // comment
    "configurations": [
      { "type": "node", "request": "launch", "name": "This", "program": "\${file}", "args": ["\${fileBasenameNoExtension}", 1], "env": { "D": "\${fileDirname}", "K": "\${env:K}" }, "windows": { "cwd": "w" } },
      { "type": "debugpy", "request": "attach", "preLaunchTask": "build" },
      { "type": "cppdbg", "name": "No" }, { "type": "constructor" }, 5,
    ] }`
  expect(launchConfigs(text, 'src/a.js')).toEqual([
    expect.objectContaining({
      name: 'This', debugger: 'js',
      config: expect.objectContaining({ program: '${workspaceFolder}/src/a.js', args: ['a', 1], env: { D: '${workspaceFolder}/src', K: '${env:K}' }, cwd: 'w' })
    }),
    expect.objectContaining({ name: 'Unnamed', debugger: 'python', before: 'build' })
  ])
  const linux = '{ "configurations": [{ "type": "python", "program": "a", "windows": { "program": "w" }, "linux": { "program": "l" } }] }'
  expect(launchConfigs(linux, undefined, 'linux')[0]?.config).toMatchObject({ program: 'l' })
  expect(launchConfigs('[]', undefined)).toEqual([])
  expect(() => launchConfigs('{', undefined)).toThrow()
})

const change = (startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number, text: string) => ({ range: { startLineNumber, startColumn, endLineNumber, endColumn }, text })
test.each([
  ['a new line above', [3, 5], change(1, 4, 1, 4, '\n'), [4, 6]],
  ['Enter at the start of the line', [3], change(3, 1, 3, 1, '\n'), [4]],
  ['Enter inside the line', [3, 4], change(3, 5, 3, 5, '\n  '), [3, 5]],
  ['typing in the line', [3], change(3, 5, 3, 6, 'x'), [3]],
  ['two lines gone above', [5], change(2, 1, 4, 1, ''), [3]],
  ['its own line gone', [3, 4], change(3, 1, 4, 1, ''), [3]],
  ['the whole text replaced', [2, 9], change(1, 1, 9, 3, 'a\nb\nc'), [2, 3]]
])('breakpoints and %s', (_, before, edit, after) => expect(moveLines(before, [edit], 20)).toEqual(after))

test('several edits at once', () => {
  expect(moveLines([2, 6], [change(1, 1, 1, 1, '\n'), change(4, 1, 4, 1, '\n\n')], 20)).toEqual([3, 9])
  expect(moveLines([8], [], 4)).toEqual([4])
})
