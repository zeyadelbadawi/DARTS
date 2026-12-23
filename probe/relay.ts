/** Sends video from this page to itself through the TURN server, exactly as two players would. */
export interface RelayResult {
  connectMs: number
  rttMs: number | null
  framesPerSecond: number
  kbps: number
  lossPercent: number
}

export const ROUTES = {
  UDP: /^turn:.*:3478\?transport=udp$/,
  TCP: /^turn:.*\?transport=tcp$/,
  'TLS 443': /^turns:.*:443\?transport=tcp$/,
} as const

export function routeServers(servers: RTCIceServer[], route: RegExp): RTCIceServer[] {
  return servers
    .map((s) => ({ ...s, urls: [s.urls].flat().filter((u) => route.test(u)) }))
    .filter((s) => s.urls.length > 0)
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export async function relayVideo(
  iceServers: RTCIceServer[],
  track: MediaStreamTrack,
  seconds: number,
  whileSending?: () => Promise<void>,
): Promise<RelayResult> {
  if (!iceServers.length) throw new Error('السيرفر مابعتش عنوان للطريق ده')
  const config: RTCConfiguration = { iceServers, iceTransportPolicy: 'relay' }
  const a = new RTCPeerConnection(config)
  const b = new RTCPeerConnection(config)
  const sink = document.createElement('video')
  sink.muted = true
  sink.playsInline = true
  try {
    // Candidates can be found before the other side has a description, so hold them until then.
    const link = (from: RTCPeerConnection, to: RTCPeerConnection) => {
      const held: RTCIceCandidate[] = []
      const add = (c: RTCIceCandidate) => void to.addIceCandidate(c).catch(() => {})
      from.onicecandidate = ({ candidate }) => candidate && (to.remoteDescription ? add(candidate) : held.push(candidate))
      return () => held.splice(0).forEach(add)
    }
    const flushToB = link(a, b)
    const flushToA = link(b, a)
    b.ontrack = ({ track: remote }) => {
      sink.srcObject = new MediaStream([remote])
      void sink.play().catch(() => {})
    }
    const height = track.getSettings().height ?? 360
    a.addTransceiver(track, {
      direction: 'sendonly',
      sendEncodings: [{ maxBitrate: 500_000, maxFramerate: 24, scaleResolutionDownBy: Math.max(1, height / 360) }],
    })
    const started = performance.now()
    await a.setLocalDescription()
    await b.setRemoteDescription(a.localDescription!)
    flushToB()
    await b.setLocalDescription()
    await a.setRemoteDescription(b.localDescription!)
    flushToA()
    await connected(a, 15_000)
    const connectMs = Math.round(performance.now() - started)

    await wait(1500) // let the encoder settle
    const before = await inbound(b)
    const from = performance.now()
    await Promise.all([wait(seconds * 1000), whileSending?.()])
    const elapsed = (performance.now() - from) / 1000
    const after = await inbound(b)
    const packets = after.packets - before.packets
    const lost = Math.max(0, after.lost - before.lost)
    return {
      connectMs,
      rttMs: await roundTrip(a),
      framesPerSecond: Math.round((after.frames - before.frames) / elapsed),
      kbps: Math.round(((after.bytes - before.bytes) * 8) / 1000 / elapsed),
      lossPercent: packets + lost ? Math.round((lost / (packets + lost)) * 1000) / 10 : 0,
    }
  } finally {
    a.close()
    b.close()
    sink.srcObject = null
  }
}

function connected(pc: RTCPeerConnection, timeout: number) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('ماوصلش في 15 ثانية')), timeout)
    const check = () => {
      if (pc.connectionState === 'connected') {
        clearTimeout(timer)
        resolve()
      } else if (pc.connectionState === 'failed') {
        clearTimeout(timer)
        reject(new Error('الاتصال اترفض'))
      }
    }
    pc.onconnectionstatechange = check
    check()
  })
}

async function inbound(pc: RTCPeerConnection) {
  for (const s of (await pc.getStats()).values())
    if (s.type === 'inbound-rtp' && s.kind === 'video')
      return {
        frames: (s.framesDecoded ?? 0) as number,
        bytes: (s.bytesReceived ?? 0) as number,
        packets: (s.packetsReceived ?? 0) as number,
        lost: (s.packetsLost ?? 0) as number,
      }
  return { frames: 0, bytes: 0, packets: 0, lost: 0 }
}

async function roundTrip(pc: RTCPeerConnection): Promise<number | null> {
  for (const s of (await pc.getStats()).values())
    if (s.type === 'candidate-pair' && s.state === 'succeeded' && s.currentRoundTripTime !== undefined)
      return Math.round(s.currentRoundTripTime * 1000)
  return null
}
