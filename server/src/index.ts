import { DurableObject } from 'cloudflare:workers'

interface Env {
  ASSETS: Fetcher
  PROBE: DurableObjectNamespace<Probe>
  /** Shared key carried by the test link, so strangers can't spend the TURN quota */
  PROBE_KEY: string
  TURN_KEY_ID: string
  TURN_KEY_API_TOKEN: string
}

const TURN_TTL_SECONDS = 600
const ISSUES_PER_DAY = 60
const MAX_SOCKETS = 20

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request)
    if (request.headers.get('Origin') !== url.origin) return new Response(null, { status: 403 })

    const probe = env.PROBE.get(env.PROBE.idFromName('probe'))
    if (url.pathname === '/api/echo' && request.headers.get('Upgrade') === 'websocket') {
      // Browsers can't set headers on a WebSocket, so the key travels as a subprotocol, not in the URL.
      const key = request.headers.get('Sec-WebSocket-Protocol') ?? ''
      if (!(await sameKey(key, env.PROBE_KEY))) return new Response(null, { status: 401 })
      return probe.fetch(request)
    }
    if (url.pathname === '/api/ice' && request.method === 'POST') {
      const key = (request.headers.get('Authorization') ?? '').replace(/^Bearer /, '')
      if (!(await sameKey(key, env.PROBE_KEY))) return new Response(null, { status: 401 })
      if (!(await probe.takeIssue())) return new Response(null, { status: 429 })
      const turn = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl: TURN_TTL_SECONDS }),
        },
      )
      if (!turn.ok) return new Response(null, { status: 502 })
      const { iceServers } = await turn.json<{ iceServers: unknown }>()
      return Response.json(
        // Shown to the tester in their own report; nothing here is stored.
        { iceServers, isp: request.cf?.asOrganization ?? null, country: request.cf?.country ?? null, edge: request.cf?.colo ?? null },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }
    return new Response(null, { status: 404 })
  },
} satisfies ExportedHandler<Env>

/** Compares digests, so timing reveals nothing. An unset key never matches. */
async function sameKey(given: string, expected: string | undefined) {
  if (!expected || !given) return false
  const digest = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  const [a, b] = await Promise.all([digest(given), digest(expected)])
  return crypto.subtle.timingSafeEqual(a, b)
}

/** Echoes WebSocket messages from a Durable Object, the way the real game server will answer. */
export class Probe extends DurableObject<Env> {
  /** Counts TURN credentials handed out today; false once the daily cap is reached. */
  async takeIssue(): Promise<boolean> {
    const day = new Date().toISOString().slice(0, 10)
    const saved = await this.ctx.storage.get<{ day: string; count: number }>('issues')
    const count = saved?.day === day ? saved.count : 0
    if (count >= ISSUES_PER_DAY) return false
    await this.ctx.storage.put('issues', { day, count: count + 1 })
    return true
  }

  async fetch(request: Request): Promise<Response> {
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response(null, { status: 503 })
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server)
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { 'Sec-WebSocket-Protocol': request.headers.get('Sec-WebSocket-Protocol')! },
    })
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== 'string' || message.length > 64) return ws.close(1009)
    ws.send(message)
  }

  webSocketClose(ws: WebSocket) {
    ws.close()
  }
}
