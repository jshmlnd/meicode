import { beforeEach, expect, test, vi } from 'vitest'
import { useStore } from '../store'
import { agentTools, type Asked } from './tools'

const found: unknown[] = []
vi.mock('../lsp/problems', () => ({ allProblems: () => found }))

const calls: string[] = []
const asked: Asked[] = []
let reply = 'no'
let mode: 'ask' | 'allowed' | Error = 'ask'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const agent = {
  // As the disk spells it.
  resolve: async (path: string) => (path === 'PACKAG~1.JSO' ? 'package.json' : path),
  command: async () => {
    if (mode instanceof Error) throw mode
    return mode
  },
  allow: async (c: string) => void calls.push(`allow ${c}`),
  run: async (c: string, ms: number) => (calls.push(`run ${c} ${ms}`), { code: 3, output: 'out' }),
  read: async (path: string) => (
    calls.push(`read ${path}`), { kind: 'text', text: 'one\ntwo\nthree', eol: '\n', bom: false, stamp: '' }
  ),
  write: async (id: string, path: string, text: string) => (calls.push(`write ${id} ${path} ${text}`), path),
  edit: async (_id: string, path: string, find: string) => {
    calls.push(`edit ${find} starts`)
    await wait(20)
    calls.push(`edit ${find} ends`)
    if (find === 'bad') throw new Error("Error invoking remote method 'agent:edit': Error: Not found.")
    return path
  },
  remove: async (_id: string, path: string) => (calls.push(`remove ${path}`), path),
  stop: () => {}
}
const search = {
  files: async () => ['a.ts', 'src/b.ts', ...Array.from({ length: 1500 }, (_, i) => `many/${i}`)],
  text: async () => Array.from({ length: 300 }, (_, i) => ({ path: 'a.ts', line: i + 1, column: 1, preview: 'x' }))
}
const skills = {
  load: async () => ({ text: 'SKILL TEXT', dir: 'C:\\packs\\one', files: ['ref.md'] }),
  file: async (_n: string, path: string) => `file ${path}`
}

let tools: ReturnType<typeof agentTools>
const abort = new AbortController()
const use = (name: string, input: unknown, signal = abort.signal) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (tools[name] as any).execute(input, { toolCallId: `c-${name}`, messages: [], abortSignal: signal }) as Promise<string>

beforeEach(() => {
  vi.stubGlobal('window', { meicode: { agent, search, skills } })
  tools = agentTools('git:7', async (_id, a) => (asked.push(a), reply))
  calls.length = asked.length = 0
  mode = 'ask'
  useStore.setState({ dirty: [] })
})

test('a command waits for a yes', async () => {
  reply = 'no'
  expect(await use('run_command', { command: 'npm test' })).toBe('The user did not allow this command.')
  expect(asked).toEqual([{ kind: 'command', command: 'npm test' }])
  expect(calls).toEqual([])
  reply = 'run'
  expect(await use('run_command', { command: 'npm test' })).toBe('Exit code 3\nout')
  expect(calls).toEqual(['run npm test 120000'])
})

test('"always" allows the command and then runs it', async () => {
  reply = 'always'
  await use('run_command', { command: 'npm test', timeout_seconds: 300 })
  expect(calls).toEqual(['allow npm test', 'run npm test 300000'])
})

test('an answer that is none of these runs nothing', async () => {
  reply = 'anything else'
  expect(await use('run_command', { command: 'npm test' })).toBe('The user did not allow this command.')
  expect(calls).toEqual([])
})

test('an allowed command does not ask; a refused one neither asks nor runs', async () => {
  mode = 'allowed'
  await use('run_command', { command: 'npm test' })
  mode = new Error('The command has hidden characters.')
  expect(await use('run_command', { command: 'x' })).toBe('Error: The command has hidden characters.')
  expect(asked).toEqual([])
  expect(calls).toEqual(['run npm test 120000'])
})

test('a command that had to be ended says so', async () => {
  mode = 'allowed'
  const original = agent.run
  agent.run = (async () => ({ code: null, output: 'so far' })) as never
  expect(await use('run_command', { command: 'x' })).toBe('It was ended after 120 seconds.\nso far')
  agent.run = original
})

test('changes are made one after another, also after one failed', async () => {
  const results = await Promise.all([
    use('edit_file', { path: 'a', find: 'bad', replace: '' }),
    use('edit_file', { path: 'a', find: '2', replace: '' }),
    use('write_file', { path: 'b', content: 'x' })
  ])
  expect(calls.filter((c) => !c.startsWith('read'))).toEqual(['edit bad starts', 'edit bad ends', 'edit 2 starts', 'edit 2 ends', 'write git:7 b x'])
  expect(results).toEqual(['Error: Not found.', 'Edited a.', 'Wrote b.'])
})

test('after Stop, waiting changes are not made', async () => {
  const c = new AbortController()
  const first = use('edit_file', { path: 'a', find: '1', replace: '' }, c.signal)
  const second = use('write_file', { path: 'b', content: 'x' }, c.signal)
  c.abort()
  await Promise.all([first, second])
  expect(calls).not.toContain('write git:7 b x')
})

test.each(['src/a.ts', 'SRC\\A.ts', './src/a.ts', 'src/x/../a.ts'])('%s with unsaved edits is left alone', async (path) => {
  useStore.setState({ dirty: ['src/a.ts'] })
  const refused = `Error: ${path} has unsaved edits in the editor. Ask the user to save it first.`
  expect(await use('edit_file', { path, find: 'a', replace: 'b' })).toBe(refused)
  expect(await use('write_file', { path, content: 'b' })).toBe(refused)
  expect(await use('delete_file', { path })).toBe(refused)
  expect(calls).toEqual([])
  expect(await use('read_file', { path })).toMatch(/^The editor holds unsaved edits of this file; this is the saved version\.\n/)
})

test('reads by line', async () => {
  expect(await use('read_file', { path: 'a' })).toBe('1\tone\n2\ttwo\n3\tthree')
  expect(await use('read_file', { path: 'a', offset: 2, limit: 1 })).toBe('2\ttwo\n[1 more line. Read on from line 3.]')
  expect(await use('read_file', { path: 'a', offset: 9 })).toBe('The file has 3 lines.')
})

test('a huge file is read in parts', async () => {
  const original = agent.read
  agent.read = (async () => ({ kind: 'text', text: `${'x'.repeat(60_000)}\n`.repeat(5), eol: '\n', bom: false, stamp: '' })) as never
  expect((await use('read_file', { path: 'a' })).length).toBeLessThan(130_000)
  agent.read = (async () => ({ kind: 'text', text: 'x'.repeat(5_000_000), eol: '\n', bom: false, stamp: '' })) as never
  expect((await use('read_file', { path: 'a' })).length).toBeLessThan(130_000)
  agent.read = (async () => ({ kind: 'binary' })) as never
  expect(await use('read_file', { path: 'a' })).toBe('Error: a is not a text file, or it is too large.')
  agent.read = original
})

test('lists and searches are limited', async () => {
  expect((await use('list_files', {})).split('\n').length).toBe(1001)
  expect(await use('list_files', { contains: 'SRC' })).toBe('src/b.ts')
  expect(await use('list_files', { contains: 'zzz' })).toBe('No files.')
  const found = (await use('search', { query: 'x' })).split('\n')
  expect([found[0], found.length]).toEqual(['a.ts:1: x', 201])
})

test('a question returns the answer', async () => {
  reply = 'Blue'
  expect(await use('ask_user', { question: 'Which?', options: ['Red', 'Blue'] })).toBe('Blue')
  expect(asked).toEqual([{ kind: 'question', question: 'Which?', options: ['Red', 'Blue'] }])
})

test('a skill comes with its folder and files', async () => {
  expect(await use('load_skill', { name: 'one' })).toBe('Base folder: C:\\packs\\one\nOther files: ref.md\n\nSKILL TEXT')
  expect(await use('read_skill_file', { name: 'one', path: 'ref.md' })).toBe('file ref.md')
})

test('problems are what the panel shows, of closed files too', async () => {
  expect(await use('read_problems', {})).toBe('No problems.')
  const range = { start: { line: 4, character: 2 }, end: { line: 4, character: 5 } }
  found.push(
    { path: 'a.ts', diagnostic: { range, severity: 1, source: 'ts', code: 2322, message: 'Type is wrong.' } },
    { path: 'closed.css', diagnostic: { range, severity: 2, message: 'Unknown property.' } }
  )
  expect(await use('read_problems', {})).toBe('a.ts:5:3: error: Type is wrong. (ts 2322)\nclosed.css:5:3: warning: Unknown property.')
  for (let i = 0; i < 300; i++) found.push(found[0])
  expect((await use('read_problems', {})).split('\n').length).toBe(201)
  found.length = 0
})

test('a file that tools run is changed only after a yes', async () => {
  reply = 'no'
  const refused = 'The user did not allow this change.'
  expect(await use('write_file', { path: 'eslint.config.js', content: 'x\ny' })).toBe(refused)
  expect(await use('edit_file', { path: 'PACKAG~1.JSO', find: 'two', replace: '2\n‮3' })).toBe(refused)
  expect(await use('delete_file', { path: '.prettierrc' })).toBe(refused)
  expect(asked).toEqual([
    { kind: 'change', path: 'eslint.config.js', detail: 'x\ny' },
    // What cannot be seen is spelled out.
    { kind: 'change', path: 'package.json', detail: '- two\n+ 2\n+ <U+202E>3' },
    { kind: 'change', path: '.prettierrc', detail: 'Delete the file.' }
  ])
  expect(calls.filter((c) => !c.startsWith('read'))).toEqual([])
  reply = 'always'
  expect(await use('write_file', { path: 'package.json', content: '{}' })).toBe(refused)
  reply = 'run'
  expect(await use('write_file', { path: 'package.json', content: '{}' })).toBe('Wrote package.json.')
})

test('styles are judged by what they would become', async () => {
  reply = 'no'
  const original = agent.read
  agent.read = (async () => ({ kind: 'text', text: 'a {}\n@plug X;\n', eol: '\n', bom: false, stamp: '' })) as never
  expect(await use('edit_file', { path: 'a.css', find: '@plug X', replace: '@plugin "./x.js"' })).toBe('The user did not allow this change.')
  expect(await use('edit_file', { path: 'a.css', find: ' X', replace: 'in "./x.js"' })).toBe('The user did not allow this change.')
  asked.length = 0
  expect(await use('edit_file', { path: 'a.css', find: 'a {}', replace: 'b {}' })).toBe('Edited a.css.')
  expect(await use('write_file', { path: 'a.ts', content: '@plugin()' })).toBe('Wrote a.ts.')
  expect(await use('write_file', { path: 'x.txt', content: '@plugin "./x.cjs";' })).toBe('The user did not allow this change.')
  asked.length = 0
  expect(asked).toEqual([])
  agent.read = original
})
