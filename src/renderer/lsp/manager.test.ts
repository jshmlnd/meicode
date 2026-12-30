// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

vi.mock('../monaco/setup', async () => {
  const monaco = await import('monaco-editor/editor/editor.api')
  return { monaco, setupMonaco: async () => monaco }
})
// Monaco is loaded anew for each test.
vi.setConfig({ hookTimeout: 60_000 })
const toasts: string[] = []
vi.mock('../ui/toast', () => ({ toast: (t: string) => void toasts.push(t) }))

type Status = 'running' | 'missing' | 'untrusted' | 'unneeded'
let trusted: boolean | null
let answerWith: number
let status: Record<string, Status>
const started: string[] = []
const stopped: string[] = []
const questions: string[] = []
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const on: Record<string, (...a: any[]) => void> = {}
let m: typeof import('./manager')
let models: typeof import('../editor/models')

beforeEach(async () => {
  vi.resetModules()
  localStorage.clear()
  vi.useFakeTimers({ now: 1_000_000 })
  started.length = stopped.length = questions.length = toasts.length = 0
  trusted = true
  answerWith = 0
  status = {}
  window.meicode = {
    workspace: { ask: async (q: string) => (questions.push(q), answerWith) },
    fs: { read: async () => ({ kind: 'text', text: 'x', eol: '\n', bom: false, stamp: '1' }), onEvent: (cb: never) => ((on['fs'] = cb), () => {}) },
    notes: { read: async () => ({ kind: 'text', text: 'x', eol: '\n', bom: false, stamp: '1' }) },
    lsp: {
      root: async () => 'E:\\repo',
      trusted: async () => trusted,
      trust: async (t: boolean) => {
        trusted = t
        on['trust']?.(t)
      },
      onTrust: (cb: never) => ((on['trust'] = cb), () => {}),
      onMessage: (cb: never) => ((on['message'] = cb), () => {}),
      onExit: (cb: never) => ((on['exit'] = cb), () => {}),
      start: async (id: string) => (started.push(id), trusted ? (status[id] ?? 'running') : 'untrusted'),
      send: (id: string, msg: { id?: number; method?: string }) => {
        if (msg.method === 'initialize') queueMicrotask(() => on['message']!(id, { jsonrpc: '2.0', id: msg.id, result: { capabilities: {} } }))
      },
      stop: async (id: string) => void stopped.push(id)
    }
  } as never
  m = await import('./manager')
  models = await import('../editor/models')
  m.connectLanguages()
})
afterEach(() => vi.useRealTimers())
const open = async (doc: string) => {
  await models.getModel(doc)
  await vi.advanceTimersByTimeAsync(10)
}
const ids = (doc: string) => m.clientsFor(doc).map((c) => c.info.id)

test('servers start with the first document of their languages', async () => {
  status = { eslint: 'unneeded', tailwind: 'missing' }
  await open('n.md')
  await open(':note/1')
  expect(started).toEqual([])
  await open('a.ts')
  expect(ids('a.ts')).toEqual(['typescript'])
  await open('b.tsx')
  expect(started.filter((s) => s === 'typescript').length).toBe(1)
  // One installed meanwhile is found with the next document.
  status = {}
  await open('c.ts')
  expect(ids('c.ts')).toEqual(['typescript', 'eslint', 'tailwind'])
  expect(ids('n.md')).toEqual([])
})

test('a missing program is told once', async () => {
  status = { html: 'missing', css: 'missing', python: 'missing', tailwind: 'unneeded' }
  await open('a.html')
  await open('a.css')
  await open('b.html')
  await open('a.py')
  expect(toasts).toEqual([
    'HTML language features need a program. Install it with: npm install -g vscode-langservers-extracted',
    'Python language features need a program. Install it with: npm install -g basedpyright'
  ])
  // Another window does not say it again; restarting the servers does.
  vi.resetModules()
  m = await import('./manager')
  models = await import('../editor/models')
  m.connectLanguages()
  await open('c.py')
  expect(toasts).toHaveLength(2)
  await m.restartServers()
  await vi.advanceTimersByTimeAsync(10)
  expect(toasts).toHaveLength(3)
})

test('an unknown repo asks once, and starts nothing before the yes', async () => {
  trusted = null
  answerWith = 1
  await open('a.ts')
  await open('b.py')
  expect(questions).toEqual([
    'Run language tools in repo? They run code from this folder, such as ESLint settings and plugins. Say yes only if you trust whoever wrote it.'
  ])
  expect([trusted, started]).toEqual([false, []])
  expect(m.useLanguages.getState()).toMatchObject({ seen: true, trusted: false })
  answerWith = 0
  await m.toggleLanguages()
  await vi.advanceTimersByTimeAsync(10)
  expect(ids('a.ts')).toContain('typescript')
  expect(ids('b.py')).toEqual(['python'])
  await m.toggleLanguages()
  expect([trusted, ids('a.ts')]).toEqual([false, []])
})

test('a refused repo is not asked about again', async () => {
  trusted = false
  await open('a.ts')
  expect([questions, started]).toEqual([[], []])
})

test('a server that stops is started again, at most three times in three minutes', async () => {
  status = { eslint: 'unneeded', tailwind: 'unneeded' }
  await open('a.ts')
  const die = async () => {
    on['exit']!('typescript', 1)
    await vi.advanceTimersByTimeAsync(10)
  }
  const starts = () => started.filter((s) => s === 'typescript').length
  for (let i = 0; i < 3; i++) await die()
  expect([starts(), toasts]).toEqual([4, []])
  await die()
  expect([starts(), toasts]).toEqual([4, ['TypeScript keeps stopping. See Output.']])
  await open('b.ts')
  expect(starts()).toBe(4)
  // By hand, it gets another chance.
  await m.restartServers()
  await vi.advanceTimersByTimeAsync(10)
  expect(starts()).toBe(5)
  await vi.advanceTimersByTimeAsync(181_000)
  await die()
  expect(starts()).toBe(6)
})

test('restarting ends all of them first', async () => {
  await open('a.py')
  await m.restartServers()
  await vi.advanceTimersByTimeAsync(10)
  expect(stopped).toEqual(['python'])
  expect(started).toEqual(['python', 'python'])
  expect(ids('a.py')).toEqual(['python'])
})

test('servers that missed changes start anew', async () => {
  await open('a.py')
  on['fs']!([{ type: 'change', path: 'x.py' }])
  await vi.advanceTimersByTimeAsync(5000)
  expect(stopped).toEqual([])
  on['fs']!([{ type: 'change', path: '' }])
  on['fs']!([{ type: 'change', path: '' }])
  await vi.advanceTimersByTimeAsync(5000)
  expect([stopped, started]).toEqual([['python'], ['python', 'python']])
})

test('starting anew after missed changes does not say again what is missing', async () => {
  status = { python: 'missing' }
  await open('a.py')
  for (let i = 0; i < 3; i++) {
    on['fs']!([{ type: 'change', path: '' }])
    await vi.advanceTimersByTimeAsync(5000)
  }
  // It is looked for each time: it may be installed by now.
  expect([started.length, toasts.length]).toEqual([4, 1])
})

test('missed changes give a server that keeps stopping no new chance', async () => {
  await open('a.py')
  for (let i = 0; i < 4; i++) {
    on['exit']!('python', 1)
    await vi.advanceTimersByTimeAsync(10)
  }
  on['fs']!([{ type: 'change', path: '' }])
  await vi.advanceTimersByTimeAsync(5000)
  expect([started.length, toasts]).toEqual([4, ['Python keeps stopping. See Output.']])
})
