// Deployed by the owner with `wrangler deploy`. Not run or type-checked in the meicode repo's tests (see the plan).
import { DurableObject } from 'cloudflare:workers'
import { Room } from '../../src/shared/room'

interface Env {
  ROOMS: DurableObjectNamespace
  TURN_KEY_ID?: string
  TURN_API_TOKEN?: string
}

const STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }]

export default {
  fetch(request: Request, env: Env): Promise<Response> | Response {
    const url = new URL(request.url)
    const code = /^\/s\/([A-Z2-9]{8})$/.exec(url.pathname)?.[1]
    if (!code || request.headers.get('upgrade') !== 'websocket') return new Response('Not found', { status: 404 })
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request)
  }
}

/** One per code. State lives in memory: the socket keeps it alive, and a session that ended stays ended. */
export class RoomDO extends DurableObject<Env> {
  private room = new Room()
  private ice: { servers: unknown[]; until: number } | null = null

  async fetch(request: Request): Promise<Response> {
    const role = new URL(request.url).searchParams.get('role')
    const [client, server] = Object.values(new WebSocketPair())
    server.accept()
    const socket = { send: (t: string) => server.send(t), close: () => server.close() }
    const id = role === 'host' ? (this.room.attachHost(socket) ? 'host' : null) : this.room.attachGuest(socket)
    if (id === null) server.close(role === 'host' ? 4409 : 4404, role === 'host' ? 'code in use' : 'no such session')
    else {
      server.addEventListener('message', (e) => typeof e.data === 'string' && this.room.receive(id, e.data))
      server.addEventListener('close', () => this.room.detach(id))
      server.addEventListener('error', () => this.room.detach(id))
      server.send(JSON.stringify({ type: 'ice', servers: await this.servers() }))
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  /** Short-lived TURN credentials; only STUN when the secrets are missing or Cloudflare does not answer. */
  private async servers(): Promise<unknown[]> {
    if (this.ice && this.ice.until > Date.now()) return this.ice.servers
    const { TURN_KEY_ID, TURN_API_TOKEN } = this.env
    if (!TURN_KEY_ID || !TURN_API_TOKEN) return STUN
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TURN_API_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ttl: 3600 })
      })
      const { iceServers } = (await r.json()) as { iceServers?: unknown[] }
      if (!Array.isArray(iceServers) || !iceServers.length) return STUN
      this.ice = { servers: iceServers, until: Date.now() + 5 * 60_000 }
      return iceServers
    } catch {
      return STUN
    }
  }
}
