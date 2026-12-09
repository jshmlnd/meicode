// The signaling room on a local port, for tests: `node e2e/signalServer.mjs` prints the port.
import { pathToFileURL } from 'node:url'
import { WebSocketServer } from 'ws'
import { Room } from '../src/shared/room.ts'

export function startSignalServer() {
  const rooms = new Map()
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://x')
    const code = /^\/s\/([A-Z2-9]{8})$/.exec(url.pathname)?.[1]
    const role = url.searchParams.get('role')
    const socket = { send: (t) => ws.send(t), close: () => ws.close() }
    let room = code && rooms.get(code)
    if (code && role === 'host' && !room) rooms.set(code, (room = new Room()))
    const id = !room ? null : role === 'host' ? (room.attachHost(socket) ? 'host' : null) : room.attachGuest(socket)
    if (id === null) return ws.close(role === 'host' ? 4409 : 4404, role === 'host' ? 'code in use' : 'no such session')
    ws.send(JSON.stringify({ type: 'ice', servers: [] }))
    ws.on('message', (data) => room.receive(id, data.toString()))
    ws.on('close', () => room.detach(id))
    ws.on('error', () => room.detach(id))
  })
  return new Promise((resolve) =>
    wss.on('listening', () =>
      resolve({
        port: wss.address().port,
        rooms,
        close: () => new Promise((done) => { wss.clients.forEach((c) => c.terminate()); wss.close(done) })
      })
    )
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(String((await startSignalServer()).port))
}
