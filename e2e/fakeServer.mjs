// A language server for tests. Answers come from script.json next to it; what it hears goes to log.jsonl.
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [, , dir, name] = process.argv
const write = (m) => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m }))
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`)
  process.stdout.write(body)
}
const script = () => {
  const text = readFileSync(join(dir, 'script.json'), 'utf8')
  // "$a.ts" is the address of a.ts in the folder.
  return JSON.parse(text, (key, value) => (typeof value === 'string' && value.startsWith('$') ? uri(value.slice(1)) : value))
}
const uri = (path) => pathToFileURL(join(process.cwd(), path)).href
const texts = new Map()
appendFileSync(join(dir, 'log.jsonl'), JSON.stringify({ name, start: process.pid, args: process.argv.slice(4), cwd: process.cwd() }) + '\n')

function problems(u) {
  if (script().capabilities?.diagnosticProvider) return
  write({ method: 'textDocument/publishDiagnostics', params: { uri: u, diagnostics: found(u) } })
}
const found = (u) =>
  (texts.get(u) ?? '').split('\n').flatMap((l, line) => {
    const at = l.search(/BAD|HMM/)
    if (at < 0) return []
    return [{ range: { start: { line, character: at }, end: { line, character: at + 3 } }, severity: l.includes('BAD') ? 1 : 2, message: `${l.slice(at, at + 3)} is not good`, source: name }]
  })

function on(m) {
  appendFileSync(join(dir, 'log.jsonl'), JSON.stringify({ name, ...m }) + '\n')
  const { method, id, params } = m
  if (method === 'exit') process.exit()
  if (method === 'textDocument/didOpen') texts.set(params.textDocument.uri, params.textDocument.text)
  if (method === 'textDocument/didChange') texts.set(params.textDocument.uri, params.contentChanges.at(-1).text)
  if (method === 'textDocument/didClose') texts.delete(params.textDocument.uri)
  if (/did(Open|Change)$/.test(method)) problems(params.textDocument.uri)
  if (id === undefined || method === undefined) return
  const s = script()
  if (method === 'initialize') return write({ id, result: { capabilities: { textDocumentSync: 1, ...s.capabilities } } })
  if (method === 'textDocument/diagnostic') return write({ id, result: { kind: 'full', items: s.nonsense ?? found(params.textDocument.uri) } })
  if (method === 'workspace/executeCommand') write({ id: 'apply', method: 'workspace/applyEdit', params: { edit: s.applyEdit } })
  setTimeout(() => write({ id, result: s[method] ?? null }), s.delay ?? 0)
}

let buf = Buffer.alloc(0)
process.stdin.on('data', (d) => {
  buf = Buffer.concat([buf, d])
  for (;;) {
    const head = buf.indexOf('\r\n\r\n')
    if (head < 0) return
    const n = Number(/(\d+)/.exec(buf.subarray(0, head).toString())[1])
    if (buf.length < head + 4 + n) return
    const m = JSON.parse(buf.subarray(head + 4, head + 4 + n).toString())
    buf = buf.subarray(head + 4 + n)
    on(m)
  }
})
process.stdin.on('end', () => process.exit())
