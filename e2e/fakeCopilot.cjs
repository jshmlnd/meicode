// Stands in for GitHub's Copilot language server. What it hears goes to the file in MEICODE_FAKE_COPILOT.
const { appendFileSync } = require('node:fs')
const out = process.env.MEICODE_FAKE_COPILOT
let id = 1
let user = null
let greeted = false
const waiting = new Map()
const send = (m) => {
  const s = JSON.stringify({ jsonrpc: '2.0', ...m })
  process.stdout.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`)
}
const ask = (method, params) => new Promise((resolve) => {
  waiting.set(id, resolve)
  send({ id: id++, method, params })
})
const status = () => (user ? { status: 'OK', user } : { status: 'NotSignedIn' })

async function chat({ workDoneToken: token, turns, tools }) {
  const conversationId = `c${id}`
  const turnId = 't'
  const say = (value) => send({ method: '$/progress', params: { token, value: { conversationId, turnId, ...value } } })
  say({ kind: 'begin' })
  const question = JSON.stringify(turns.at(-1).request)
  if (question.includes('no-quota')) say({ kind: 'end', error: { message: 'You have no premium requests left.' } })
  else {
    say({ kind: 'report', editAgentRounds: [{ roundId: 1, reply: 'I will ' }] })
    say({ kind: 'report', editAgentRounds: [{ roundId: 1, reply: 'change it.' }] })
    const run = (name, input) => ask('conversation/invokeClientTool', { name: `meicode_${name}`, input, conversationId, turnId, roundId: 1, toolCallId: `call${id}` })
    await run('edit_file', { path: 'a.ts', find: 'before = 1', replace: 'before = 2' })
    const [{ content }] = await run('run_command', { command: 'echo hi' })
    say({ kind: 'report', editAgentRounds: [{ roundId: 2, reply: `The command said: ${content[0].value}` }], contextSize: { totalUsedTokens: 12000, totalTokenLimit: 48000 } })
    say({ kind: 'report', tokenUsage: { promptTokens: 2300, completionTokens: 100 } })
    say({ kind: 'end' })
  }
  return { conversationId, turnId }
}

const answers = {
  initialize: () => ({ capabilities: { textDocumentSync: { openClose: true, change: 2 } } }),
  checkStatus: status,
  signIn: () => ({ status: 'PromptUserDeviceFlow', userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device' }),
  signOut: () => ((user = null), status()),
  'copilot/models': () => [
    { id: 'gpt-41-copilot', modelName: 'GPT-4.1 Copilot', scopes: ['completion'] },
    { id: 'auto', modelName: 'Auto', scopes: ['chat-panel', 'agent-panel'] }
  ],
  'workspace/executeCommand': async ({ command }) => {
    if (command !== 'github.copilot.finishDeviceFlow') return true
    await ask('window/showDocument', { uri: 'https://evil.example/', external: true })
    await ask('window/showDocument', { uri: 'https://github.com/login/device', external: true })
    user = 'octo'
    return status()
  },
  checkQuota: () => ({
    chat: { percentRemaining: 100, unlimited: true, entitlement: 0 },
    completions: { percentRemaining: 75, unlimited: false, entitlement: 2000 },
    premiumInteractions: { percentRemaining: 70.5, unlimited: false, entitlement: 200 },
    resetDateUtc: '2027-01-01T00:00:00.000Z'
  }),
  'conversation/registerTools': ({ tools }) => [...tools, { name: 'read_file' }, { name: 'list_dir' }],
  'conversation/create': chat,
  'textDocument/inlineCompletion': ({ position: { line, character } }) => ({
    items: [{
      insertText: 'let x = before',
      range: { start: { line, character: 0 }, end: { line, character } },
      command: { command: 'github.copilot.didAcceptCompletionItem', arguments: ['1'] }
    }]
  })
}

let buffer = Buffer.alloc(0)
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const end = buffer.indexOf('\r\n\r\n')
    if (end < 0) return
    const length = Number(/(\d+)/.exec(buffer.subarray(0, end).toString())[1])
    if (buffer.length < end + 4 + length) return
    const m = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString())
    buffer = buffer.subarray(end + 4 + length)
    if (!m.method) {
      waiting.get(m.id)?.(m.result)
      continue
    }
    if (out) appendFileSync(out, `${JSON.stringify({ method: m.method, params: m.params })}\n`)
    if (m.id === undefined) continue
    // The real one is as strict.
    if (m.method === 'initialize' && greeted) {
      send({ id: m.id, error: { code: -32600, message: 'initialize request sent after initialized notification' } })
      continue
    }
    greeted = true
    void Promise.resolve((answers[m.method] ?? (() => null))(m.params)).then((result) => send({ id: m.id, result }))
  }
})
