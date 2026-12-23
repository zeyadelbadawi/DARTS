import { VisionEngine, cameraErrorText } from '../src/vision/engine'
import { colorFromRgb } from '../src/vision/tracker'
import { relayVideo, ROUTES, routeServers } from './relay'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

// The key arrives after #, which browsers never send to servers; drop it from the address bar.
const key = decodeURIComponent(location.hash.slice(1))
history.replaceState(null, '', location.pathname)

const lines: string[] = []
const engine = new VisionEngine()

/** Runs one check, shows its result, and never lets a failure stop the rest. */
async function step<T>(title: string, run: () => Promise<{ text: string; value: T }>): Promise<T | null> {
  const row = document.createElement('li')
  const label = document.createElement('span')
  const result = document.createElement('b')
  label.textContent = title
  result.textContent = 'بيختبر…'
  row.append(label, result)
  $('steps').append(row)
  let value: T | null = null
  try {
    const done = await run()
    value = done.value
    result.textContent = done.text
    row.className = 'ok'
  } catch (error) {
    result.textContent = error instanceof Error && error.message ? error.message : 'فشل'
    row.className = 'bad'
  }
  lines.push(`${row.className === 'ok' ? '✅' : '❌'} ${title}: ${result.textContent}`)
  return value
}

function echo(): Promise<{ median: number; worst: number }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/echo`, key)
    const times: number[] = []
    let sent = 0
    const finish = (error?: string) => {
      clearTimeout(timer)
      ws.onclose = null
      ws.close()
      if (error) return reject(new Error(error))
      times.sort((a, b) => a - b)
      resolve({ median: Math.round(times[times.length >> 1]), worst: Math.round(times[times.length - 1]) })
    }
    const timer = setTimeout(() => finish(times.length ? 'الاتصال بيقطع' : 'ماوصلش في 20 ثانية'), 20_000)
    const ping = () => {
      sent = performance.now()
      ws.send(String(times.length))
    }
    ws.onopen = ping
    ws.onmessage = () => {
      times.push(performance.now() - sent)
      if (times.length === 20) finish()
      else setTimeout(ping, 200)
    }
    ws.onclose = () => finish('الاتصال اتقفل')
  })
}

/** Frames per second the ball tracker really gets through. */
function trackingRate(ms: number): Promise<number> {
  return new Promise((resolve) => {
    let frames = 0
    const stop = engine.listen(() => void frames++)
    setTimeout(() => {
      stop()
      resolve(Math.round(frames / (ms / 1000)))
    }, ms)
  })
}

/** Moving test picture, for the network checks that don't need the camera. */
function testPicture() {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 360
  const ctx = canvas.getContext('2d')!
  const timer = setInterval(() => {
    const t = performance.now() / 1000
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = `hsl(${(i * 23 + t * 60) % 360} 60% 50%)`
      ctx.fillRect(i * 40, 0, 40, 360)
    }
    ctx.fillStyle = '#fff'
    ctx.fillRect(280 + 240 * Math.sin(t * 2), 140, 80, 80)
  }, 40)
  const [track] = canvas.captureStream(24).getVideoTracks()
  return { track, stop: () => (clearInterval(timer), track.stop()) }
}

async function run() {
  const socket = await step('الاتصال بسيرفر اللعبة', async () => {
    const value = await echo()
    return { text: `${value.median}ms، أبطأ رد ${value.worst}ms`, value }
  })

  let servers: RTCIceServer[] = []
  await step('سيرفر الفيديو بيرد', async () => {
    const response = await fetch('/api/ice', { method: 'POST', headers: { Authorization: `Bearer ${key}` } })
    if (response.status === 429) throw new Error('حد الاختبارات اليومي خلص. جرّب بكرة')
    if (!response.ok) throw new Error(`السيرفر رد بخطأ ${response.status}`)
    const data = (await response.json()) as { iceServers: RTCIceServer[]; isp: string | null; country: string | null; edge: string | null }
    servers = data.iceServers
    return { text: [data.isp, data.country, data.edge].filter(Boolean).join('، ') || 'تمام', value: true }
  })

  const working: string[] = []
  if (servers.length) {
    const picture = testPicture()
    for (const [name, pattern] of Object.entries(ROUTES)) {
      const ok = await step(`فيديو عن طريق ${name}`, async () => {
        const r = await relayVideo(routeServers(servers, pattern), picture.track, 6)
        if (r.framesPerSecond < 5) throw new Error(`وصل بس الصورة بتقطع: ${r.framesPerSecond} صورة/ث، فقد ${r.lossPercent}%`)
        return { text: `${r.framesPerSecond} صورة/ث، ${r.kbps}kbps، تأخير ${r.rttMs ?? '؟'}ms، فقد ${r.lossPercent}%`, value: true }
      })
      if (ok) working.push(name)
    }
    picture.stop()
  }

  let alone: number | null = null
  let together: number | null = null
  alone = await step('سرعة تتبع الكورة لوحدها', async () => {
    try {
      await engine.start()
    } catch (error) {
      throw new Error(cameraErrorText(error))
    }
    engine.track(colorFromRgb(205, 35, 40))
    await trackingRate(1500)
    const value = await trackingRate(5000)
    return { text: `${value} صورة/ث`, value }
  })
  if (alone !== null && working.length) {
    together = await step('سرعة التتبع والفيديو شغال', async () => {
      const [camera] = (engine.video.srcObject as MediaStream).getVideoTracks()
      let value = 0
      await relayVideo(routeServers(servers, ROUTES[working[0] as keyof typeof ROUTES]), camera, 6, async () => {
        value = await trackingRate(6000)
      })
      return { text: `${value} صورة/ث`, value }
    })
  }
  engine.stop()

  if (!socket) return 'اللعب الأونلاين مش هيشتغل على الشبكة دي'
  if (!working.length) return 'اللعب شغال، والفيديو محجوب على الشبكة دي'
  if (alone === null) return 'الشبكة تمام، بس الكاميرا مااتختبرتش'
  if (together !== null && together < alone * 0.75) return 'الشبكة تمام، بس الجهاز بيبطّأ مع الفيديو'
  return 'كله شغال'
}

if (!key) {
  $('problem').hidden = false
  $('problem').textContent = 'اللينك ناقص. افتح اللينك الكامل زي ما اتبعتلك.'
  $<HTMLButtonElement>('run').disabled = true
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = $<HTMLButtonElement>('run')
  button.disabled = true
  $('done').hidden = true
  $('steps').replaceChildren()
  lines.length = 0
  const verdict = await run()
  const agent = navigator.userAgent.match(/(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/)
  const header = [
    `نيشان، اختبار الاتصال: ${verdict}`,
    `${$<HTMLInputElement>('name').value.trim()}، ${$<HTMLSelectElement>('network').value}`,
    `${agent ? `${agent[1]} ${agent[2]}` : 'متصفح غير معروف'}، ${navigator.hardwareConcurrency ?? '؟'} أنوية`,
  ]
  $('verdict').textContent = verdict
  $<HTMLTextAreaElement>('report').value = [...header, ...lines].join('\n')
  $('done').hidden = false
  button.disabled = false
  button.textContent = 'اختبر تاني'
})

$('copy').addEventListener('click', async () => {
  const report = $<HTMLTextAreaElement>('report')
  try {
    await navigator.clipboard.writeText(report.value)
    $('copy').textContent = 'اتنسخت'
  } catch {
    report.select()
  }
})
