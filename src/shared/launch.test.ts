import { expect, test } from 'vitest'
import { defaultLaunch, readLaunch, resolveLaunch, type Vars } from './launch'

const vars: Vars = { root: 'E:\\ws\\proj', file: 'src/app.test.ts', env: { FOO: 'bar' }, home: 'C:\\Users\\me' }
const one = (config: object) => readLaunch(JSON.stringify({ configurations: [{ name: 'a', type: 'node', request: 'launch', ...config }] })).launches[0]!

test('reads launch.json with comments and trailing commas', () => {
  const text = `{
    // mine
    "version": "0.2.0",
    "configurations": [
      { "name": "Web", "type": "node", "request": "launch", "program": "a.js", "preLaunchTask": "build", },
      { "name": "Py", "type": "python", "request": "attach", },
    ],
  }`
  expect(readLaunch(text)).toEqual({
    launches: [
      { name: 'Web', adapter: 'js', request: 'launch', preLaunchTask: 'build', config: expect.objectContaining({ program: 'a.js' }) },
      { name: 'Py', adapter: 'python', request: 'attach', config: expect.objectContaining({ type: 'python' }) }
    ],
    problems: []
  })
})

test('what cannot be used is said', () => {
  const read = (v: unknown) => readLaunch(typeof v === 'string' ? v : JSON.stringify(v))
  expect(read('{').problems[0]).toContain('launch.json cannot be read')
  for (const v of [null, [], 5, {}, { configurations: {} }]) expect(read(v)).toEqual({ launches: [], problems: [] })
  const { launches, problems } = read({ configurations: [null, 5, {}, { name: 'x' }, { name: 'C', type: 'chrome', request: 'launch' }, { name: 'R', type: 'node', request: 'run' }, { type: 'node', request: 'launch' }] })
  expect(launches).toEqual([])
  expect(problems).toContain('"C": the type chrome is not supported.')
  expect(problems).toContain('"R": "request" must be launch or attach.')
  expect(read({ configurations: Array.from({ length: 1000 }, (_, i) => ({ name: `n${i}`, type: 'node', request: 'launch' })) }).launches).toHaveLength(200)
})

test('variables are replaced at any depth', () => {
  const config = resolveLaunch(
    one({
      program: '${file}',
      args: ['${workspaceFolder}', '${workspaceRoot}${/}x', '${workspaceFolderBasename}', '${relativeFile}', '${relativeFileDirname}', '${fileBasename}', '${fileBasenameNoExtension}', '${fileDirname}', '${fileExtname}', '${userHome}', '${pathSeparator}', '${cwd}', '$HOME ${x'],
      env: { A: '${env:FOO}', B: '${env:MISSING}', C: null, '${env:FOO}': 'k' },
      nested: [{ deep: ['${env:FOO}'] }]
    }),
    vars
  )
  expect(config['program']).toBe('E:\\ws\\proj\\src\\app.test.ts')
  expect(config['args']).toEqual(['E:\\ws\\proj', 'E:\\ws\\proj\\x', 'proj', 'src\\app.test.ts', 'src', 'app.test.ts', 'app.test', 'E:\\ws\\proj\\src', '.ts', 'C:\\Users\\me', '\\', 'E:\\ws\\proj', '$HOME ${x'])
  expect(config['env']).toEqual({ A: 'bar', B: '', C: null, '${env:FOO}': 'k' })
  expect(config['nested']).toEqual([{ deep: ['bar'] }])
})

test('what cannot be replaced stops the start', () => {
  for (const name of ['command:pick', 'input:port', 'config:python.path', 'nope']) {
    expect(() => resolveLaunch(one({ program: `\${${name}}` }), vars), name).toThrow(`\${${name}}`)
  }
  expect(() => resolveLaunch(one({ program: '${file}' }), { ...vars, file: null })).toThrow('Open the file to debug first.')
  expect(() => resolveLaunch(one({ program: 'a.js' }), { ...vars, file: null })).not.toThrow()
})

test('defaults, and what is given wins', () => {
  expect(resolveLaunch(one({ debugServer: 4711, preLaunchTask: 't', postDebugTask: 'u' }), vars)).toEqual({
    name: 'a', type: 'pwa-node', request: 'launch', cwd: 'E:\\ws\\proj', console: 'internalConsole', outputCapture: 'std', __workspaceFolder: 'E:\\ws\\proj'
  })
  const py = { ...one({}), adapter: 'python' as const, config: { name: 'p', type: 'python', request: 'launch' } }
  expect(resolveLaunch(py, vars)).toEqual({ name: 'p', type: 'debugpy', request: 'launch', cwd: 'E:\\ws\\proj', console: 'integratedTerminal', justMyCode: true })
  expect(resolveLaunch(one({ cwd: 'x', console: 'integratedTerminal', outputCapture: 'console' }), vars)).toMatchObject({ cwd: 'x', console: 'integratedTerminal', outputCapture: 'console' })
})

test('without a launch.json, the active file', () => {
  for (const ending of ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts']) expect(defaultLaunch(`a/b.${ending}`)).toMatchObject({ adapter: 'js', config: { program: '${file}', type: 'node' } })
  expect(defaultLaunch('a.PY')).toMatchObject({ adapter: 'python', name: 'Debug a.PY', config: { program: '${file}', type: 'debugpy' } })
  for (const path of ['a.tsx', 'a.jsx', 'a.txt', 'js', 'a']) expect(defaultLaunch(path), path).toBeNull()
})

test('a hostile file does nothing special', () => {
  const launch = readLaunch('{"configurations":[{"name":"a","type":"node","request":"launch","__proto__":{"x":1},"env":{"__proto__":{"y":1}}}]}').launches[0]!
  const config = resolveLaunch(launch, vars)
  expect(({} as { x?: number }).x).toBeUndefined()
  expect(Object.getPrototypeOf(config)).toBe(Object.prototype)
  expect(config['x']).toBeUndefined()
})

test('in a container the variables are posix paths', () => {
  const config = resolveLaunch(
    one({ program: '${file}', args: ['${workspaceFolder}', '${relativeFile}', '${fileDirname}', '${pathSeparator}', '${workspaceFolderBasename}'] }),
    { ...vars, root: '/workspaces/proj' }
  )
  expect(config['program']).toBe('/workspaces/proj/src/app.test.ts')
  expect(config['args']).toEqual(['/workspaces/proj', 'src/app.test.ts', '/workspaces/proj/src', '/', 'proj'])
})
