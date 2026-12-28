// Stands in for js-debug: no program runs. It stops at every breakpoint, and says what it was told.
const { createServer } = require('node:net')
exports.talk = talk
function talk(socket, out = socket) {
  let rest = Buffer.alloc(0)
  let seq = 1
  let file = ''
  let line = 0
  let lines = []
  const send = (m) => {
    const body = Buffer.from(JSON.stringify({ seq: seq++, ...m }))
    out.write(`Content-Length: ${body.length}\r\n\r\n`)
    out.write(body)
  }
  const event = (event, body = {}) => send({ type: 'event', event, body })
  const go = () => {
    const next = lines.find((l) => l > line)
    if (!next) return event('output', { category: 'stdout', output: '\x1b[32mdone\x1b[0m\n' }), event('terminated')
    line = next
    event('stopped', { reason: 'breakpoint', threadId: 7 })
  }
  let launch
  const answers = {
    initialize: () => ({ supportsConfigurationDoneRequest: true }),
    setBreakpoints: (a) => {
      if (a.source.path === file) lines = a.breakpoints.map((b) => b.line)
      return {}
    },
    stackTrace: () => ({ stackFrames: [{ id: 1, name: 'work', line, column: 1, source: { name: file.split(/[\\/]/).pop(), path: file } }, { id: 2, name: 'outside', line: 9, column: 1, source: { name: 'x', path: 'C:/no/x.js' } }] }),
    scopes: (a) => ({ scopes: a.frameId === 1 ? [{ name: 'Local', variablesReference: 10 }] : [] }),
    variables: (a) => ({ variables: a.variablesReference === 10 ? [{ name: 'line', value: String(line), variablesReference: 0 }, { name: 'box', value: '{…}', variablesReference: 11 }] : [{ name: 'deep', value: "'yes'", variablesReference: 0 }] })
  }
  const take = (m) => {
    const a = m.arguments ?? {}
    const reply = (extra) => send({ type: 'response', request_seq: m.seq, command: m.command, success: true, ...extra })
    if (m.command === 'launch') {
      file = a.program
      launch = reply
      if (/fail/.test(file)) return reply({ success: false, message: 'x', body: { error: { format: 'No {what}', variables: { what: 'luck' } } } })
      return event('initialized')
    }
    if (m.command === 'evaluate') return a.expression === 'bad' ? reply({ success: false, message: 'bad is not defined' }) : reply({ body: { result: `<${a.expression}>`, variablesReference: 0 } })
    reply({ body: answers[m.command]?.(a) ?? {} })
    if (m.command === 'configurationDone') {
      launch({})
      if (/loud/.test(file)) for (let i = 0; i < 20_000; i++) event('output', { category: 'stdout', output: `line ${i}\n` })
      go()
    }
    if (m.command === 'continue') go()
    if (m.command === 'next') line++, event('stopped', { reason: 'step', threadId: 7 })
    if (m.command === 'disconnect') event('terminated')
  }
  socket.on('data', (chunk) => {
    rest = Buffer.concat([rest, chunk])
    for (;;) {
      const at = rest.indexOf('\r\n\r\n')
      if (at < 0) return
      const length = Number(/\d+/.exec(rest.toString('utf8', 0, at))[0])
      if (rest.length < at + 4 + length) return
      const text = rest.toString('utf8', at + 4, at + 4 + length)
      rest = rest.subarray(at + 4 + length)
      take(JSON.parse(text))
    }
  })
  socket.on('error', () => {})
}
if (require.main === module) {
  const server = createServer((socket) => talk(socket))
  server.listen(0, '127.0.0.1', () => console.log(`Debug server listening at 127.0.0.1:${server.address().port}`))
}
