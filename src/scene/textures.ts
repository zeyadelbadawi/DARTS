import * as THREE from 'three'
import { R, SECTORS } from '../game/board'

/** Every surface is painted in code, so the game ships without image assets. */

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const LATTICE = (() => {
  const rand = rng(7)
  return Float32Array.from({ length: 65536 }, rand)
})()

function valueNoise(x: number, y: number) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const u = fx * fx * (3 - 2 * fx)
  const v = fy * fy * (3 - 2 * fy)
  const l = (a: number, b: number) => LATTICE[((b & 255) << 8) | (a & 255)]
  const top = l(xi, yi) + (l(xi + 1, yi) - l(xi, yi)) * u
  const bottom = l(xi, yi + 1) + (l(xi + 1, yi + 1) - l(xi, yi + 1)) * u
  return top + (bottom - top) * v
}

function fbm(x: number, y: number, octaves: number) {
  let sum = 0
  let amp = 0.5
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x, y)
    x *= 2.03
    y *= 2.03
    amp *= 0.5
  }
  return sum / (1 - 0.5 ** octaves)
}

export function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return { canvas, ctx: canvas.getContext('2d')! }
}

export function toTexture(canvas: HTMLCanvasElement, color = true) {
  const t = new THREE.CanvasTexture(canvas)
  if (color) t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

function shade(canvas: HTMLCanvasElement, fn: (x: number, y: number) => number) {
  const ctx = canvas.getContext('2d')!
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = img.data
  for (let y = 0, i = 0; y < canvas.height; y++)
    for (let x = 0; x < canvas.width; x++, i += 4) {
      const k = fn(x, y)
      d[i] *= k
      d[i + 1] *= k
      d[i + 2] *= k
    }
  ctx.putImageData(img, 0, 0)
}

function heightMap(width: number, height: number, fn: (x: number, y: number) => number) {
  const { canvas, ctx } = makeCanvas(width, height)
  const img = ctx.createImageData(width, height)
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255 * fn(x, y)
      img.data[i + 3] = 255
    }
  ctx.putImageData(img, 0, 0)
  return toTexture(canvas, false)
}

/**
 * `classic` is the regulation red/green. `blue` is used when the camera watches the screen for a
 * red or green object, which would otherwise disappear against its own colour.
 */
export type BoardPaint = 'classic' | 'blue'
const PAINT = {
  classic: { dark: '#191815', light: '#e2d1a6', a: '#c01f2a', b: '#0d7041' },
  blue: { dark: '#191815', light: '#e2d1a6', a: '#1d4e9e', b: '#d99a1c' },
}

/** Sisal face; the canvas spans ±doubleOut plus a small margin. */
export const FACE_HALF = R.doubleOut + 6

export function boardFace(paint: BoardPaint, size: number) {
  const { canvas, ctx } = makeCanvas(size, size)
  const c = size / 2
  const k = c / FACE_HALF
  const p = PAINT[paint]
  ctx.fillStyle = p.dark
  ctx.fillRect(0, 0, size, size)
  const wedge = (i: number, inner: number, outer: number, fill: string) => {
    const mid = (i / 20) * Math.PI * 2 - Math.PI / 2
    ctx.beginPath()
    ctx.arc(c, c, outer * k, mid - Math.PI / 20, mid + Math.PI / 20)
    ctx.arc(c, c, inner * k, mid + Math.PI / 20, mid - Math.PI / 20, true)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
  }
  SECTORS.forEach((_, i) => {
    wedge(i, 0, R.doubleIn, i % 2 ? p.light : p.dark)
    wedge(i, R.trebleIn, R.trebleOut, i % 2 ? p.b : p.a)
    wedge(i, R.doubleIn, R.doubleOut, i % 2 ? p.b : p.a)
  })
  for (const [r, fill] of [[R.outerBull, p.b], [R.bull, p.a]] as const) {
    ctx.beginPath()
    ctx.arc(c, c, r * k, 0, Math.PI * 2)
    ctx.fillStyle = fill
    ctx.fill()
  }
  const rand = rng(11)
  const f = 2048 / size
  // Sisal is bundles of fibre seen end-on: fine speckle over soft blotches.
  shade(canvas, (x, y) => {
    const worn = 1.05 - 0.13 * Math.exp(-(((x - c) ** 2 + (y - c) ** 2) / (size * 0.17) ** 2))
    return worn * (0.7 + 0.24 * rand() + 0.22 * fbm(x * f * 0.16, y * f * 0.16, 2) + 0.14 * fbm(x * f * 0.012, y * f * 0.012, 3))
  })
  return toTexture(canvas)
}

export function sisalBump() {
  const rand = rng(23)
  return heightMap(1024, 1024, (x, y) => 0.55 * rand() + 0.45 * valueNoise(x * 0.4, y * 0.4))
}

/** Wire numerals, drawn as bent wire rather than solid type. */
export function numberRing(size: number) {
  const { canvas, ctx } = makeCanvas(size, size)
  const k = size / 2 / R.board
  ctx.translate(size / 2, size / 2)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.font = `400 ${31 * k}px "Readex Pro Variable", sans-serif`
  SECTORS.forEach((n, i) => {
    ctx.save()
    const a = (i / 20) * Math.PI * 2
    ctx.rotate(a)
    ctx.translate(0, -197 * k)
    // Numbers on the lower half are flipped so they read upright from the oche.
    if (i > 5 && i < 15) ctx.rotate(Math.PI)
    ctx.fillStyle = '#e9e6dc'
    ctx.fillText(String(n), 0, 1.5 * k)
    ctx.restore()
  })
  return toTexture(canvas)
}

export function wood(width: number, height: number, tone: [number, number, number], seed: number) {
  const { canvas, ctx } = makeCanvas(width, height)
  ctx.fillStyle = `rgb(${tone.join(' ')})`
  ctx.fillRect(0, 0, width, height)
  const s = 512 / width
  shade(canvas, (px, py) => {
    const x = px * s
    const y = py * s
    const bend = fbm(x * 0.008 + seed, y * 0.0022 + seed, 3) * 9
    const rings = 0.5 + 0.5 * Math.sin((x * 0.035 + bend) * 6)
    const pores = valueNoise(x * 0.9 + seed * 9, y * 0.018)
    const streak = fbm(x * 0.09 + seed * 5, y * 0.004, 2)
    return 0.62 + 0.24 * rings * streak + 0.3 * streak + 0.16 * pores
  })
  return toTexture(canvas)
}

export function plaster() {
  const size = 1024
  const { canvas, ctx } = makeCanvas(size, size)
  ctx.fillStyle = '#3f8172'
  ctx.fillRect(0, 0, size, size)
  const rand = rng(5)
  shade(canvas, (x, y) => 0.78 + 0.34 * fbm(x * 0.006, y * 0.009, 4) + 0.05 * rand())
  return toTexture(canvas)
}

export function plasterBump() {
  return heightMap(512, 512, (x, y) => 0.7 * fbm(x * 0.02, y * 0.035, 4) + 0.3 * fbm(x * 0.15, y * 0.15, 2))
}

/**
 * The closed doors: a hand-painted Cairo shop sign. Both doors share this canvas, half each.
 */
export function shopSign(width: number, height: number) {
  const { canvas, ctx } = makeCanvas(width, height)
  const cx = width / 2
  ctx.fillStyle = '#7e1a20'
  ctx.fillRect(0, 0, width, height)

  // Rays from behind the lettering, alternating like board sectors.
  const ry = height * 0.36
  ctx.save()
  ctx.beginPath()
  ctx.rect(width * 0.045, height * 0.045, width * 0.91, height * 0.91)
  ctx.clip()
  for (let i = 0; i < 40; i++) {
    const a = ((i + 0.5) / 40) * Math.PI * 2
    ctx.beginPath()
    ctx.moveTo(cx, ry)
    ctx.arc(cx, ry, width, a, a + Math.PI / 20)
    ctx.closePath()
    ctx.fillStyle = i % 2 ? '#8f2026' : '#74161c'
    ctx.fill()
  }
  ctx.restore()

  const gold = ctx.createLinearGradient(0, height * 0.1, 0, height * 0.6)
  gold.addColorStop(0, '#f7dc8b')
  gold.addColorStop(0.5, '#e2a83a')
  gold.addColorStop(1, '#b87a1e')

  ctx.strokeStyle = '#e0a93b'
  const frame = (inset: number, line: number) => {
    ctx.lineWidth = line
    ctx.beginPath()
    ctx.roundRect(width * inset, height * inset, width * (1 - 2 * inset), height * (1 - 2 * inset), width * 0.02)
    ctx.stroke()
  }
  frame(0.045, width * 0.006)
  frame(0.062, width * 0.002)
  // Corner fans echo the board's sectors.
  for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    ctx.save()
    ctx.translate(sx > 0 ? width * 0.062 : width * 0.938, sy > 0 ? height * 0.062 : height * 0.938)
    ctx.scale(sx, sy)
    const r = width * 0.095
    for (let i = 0; i < 5; i++) {
      for (const [from, to, on] of [[0.86, 1, i % 2 === 0], [0.2, 0.86, i % 2 === 1]] as const) {
        ctx.beginPath()
        ctx.arc(0, 0, r * to, (i / 5) * (Math.PI / 2), ((i + 1) / 5) * (Math.PI / 2))
        ctx.arc(0, 0, r * from, ((i + 1) / 5) * (Math.PI / 2), (i / 5) * (Math.PI / 2), true)
        ctx.closePath()
        ctx.fillStyle = on ? '#e0a93b' : '#1b5a4c'
        ctx.fill()
      }
    }
    ctx.restore()
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'
  ctx.direction = 'rtl'
  const size = width * 0.33
  ctx.font = `${size}px Rakkas`
  const y = height * 0.45
  // Block shadow, outline, then gilding, in the order a sign painter works.
  for (let i = 26; i > 0; i--) {
    ctx.fillStyle = i > 22 ? '#2a0709' : '#143f36'
    ctx.fillText('نيشان', cx - (i * width) / 1500, y + (i * width) / 1500)
  }
  ctx.strokeStyle = '#fbeec4'
  ctx.lineWidth = width * 0.009
  ctx.strokeText('نيشان', cx, y)
  ctx.fillStyle = gold
  ctx.fillText('نيشان', cx, y)

  const rand = rng(31)
  shade(canvas, (x, y2) => 0.84 + 0.2 * fbm(x * 0.012, y2 * 0.012, 4) + 0.06 * rand())
  return toTexture(canvas)
}

export interface SlatePlayer {
  name: string
  color: string
  score: number
  /** Scores left after earlier visits, oldest first */
  history: number[]
  average: string
  target: string | null
  active: boolean
  dartsLeft: number
  winner: boolean
}

const CHALK = '#f1ecdf'

/** Draws one door's chalkboard with up to two players. */
export function drawSlate(canvas: HTMLCanvasElement, players: SlatePlayer[], seed: number) {
  const ctx = canvas.getContext('2d')!
  const { width: w, height: h } = canvas
  ctx.globalCompositeOperation = 'source-over'
  ctx.clearRect(0, 0, w, h)
  const usable = h * 0.79
  const slot = usable / Math.max(1, players.length)
  players.forEach((p, i) => drawPlayer(ctx, p, w, slot * i + h * 0.03, players.length > 1, seed + i))
  if (players.length > 1) chalkLine(ctx, w * 0.1, slot + h * 0.015, w * 0.9, slot + h * 0.012, 5, CHALK, 3)

  // Knock specks out of the strokes so they read as chalk on slate.
  const rand = rng(seed + 90)
  ctx.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < w * h * 0.02; i++) {
    ctx.fillStyle = `rgb(0 0 0 / ${0.35 + rand() * 0.6})`
    const s = 1 + rand() * 2.4
    ctx.fillRect(rand() * w, rand() * h, s * (1 + rand()), s)
  }
  // Slate itself goes underneath.
  ctx.globalCompositeOperation = 'destination-over'
  for (let i = 0; i < 26; i++) {
    const x = rand() * w
    const y = rand() * h
    const r = w * (0.12 + rand() * 0.3)
    const smudge = ctx.createRadialGradient(x, y, 0, x, y, r)
    smudge.addColorStop(0, 'rgb(210 220 210 / .035)')
    smudge.addColorStop(1, 'rgb(210 220 210 / 0)')
    ctx.fillStyle = smudge
    ctx.fillRect(0, 0, w, h)
  }
  ctx.fillStyle = '#20292a'
  ctx.fillRect(0, 0, w, h)
  ctx.globalCompositeOperation = 'source-over'
}

function drawPlayer(
  ctx: CanvasRenderingContext2D,
  p: SlatePlayer,
  w: number,
  top: number,
  compact: boolean,
  seed: number,
) {
  const cx = w / 2
  ctx.save()
  ctx.globalAlpha = p.active || p.winner ? 1 : 0.62
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.direction = 'rtl'
  ctx.fillStyle = CHALK

  let size = w * (compact ? 0.15 : 0.19)
  ctx.font = `${size}px Rakkas`
  const widest = w * 0.74
  const measured = ctx.measureText(p.name).width
  if (measured > widest) {
    size *= widest / measured
    ctx.font = `${size}px Rakkas`
  }
  const nameY = top + w * (compact ? 0.115 : 0.17)
  ctx.fillText(p.name, cx, nameY)
  const nameW = Math.min(widest, ctx.measureText(p.name).width)
  if (p.active) chalkLoop(ctx, cx, nameY, nameW / 2 + w * 0.07, w * (compact ? 0.095 : 0.135), p.color, seed)
  else chalkLine(ctx, cx - nameW / 2, nameY + w * 0.11, cx + nameW / 2, nameY + w * 0.105, w * 0.012, p.color, seed)

  const scoreY = top + w * (compact ? 0.365 : 0.56)
  ctx.font = `700 ${w * (compact ? 0.27 : 0.4)}px "Readex Pro Variable"`
  ctx.direction = 'ltr'
  ctx.fillText(String(p.score), cx, scoreY)

  // One tally stroke per dart still in hand.
  const tallyY = scoreY + w * (compact ? 0.18 : 0.29)
  if (p.active)
    for (let i = 0; i < 3; i++) {
      const x = cx + (i - 1) * w * 0.07
      ctx.globalAlpha = i < p.dartsLeft ? 1 : 0.22
      chalkLine(ctx, x + w * 0.008, tallyY - w * 0.04, x - w * 0.008, tallyY + w * 0.04, w * 0.018, p.color, seed + i)
    }
  ctx.globalAlpha = p.active || p.winner ? 1 : 0.62

  ctx.direction = 'rtl'
  ctx.font = `400 ${w * 0.066}px "Readex Pro Variable"`
  ctx.fillStyle = CHALK
  const note = p.target ? `الهدف: ${p.target}` : `متوسط ${p.average}`
  ctx.fillText(note, cx, tallyY + w * (compact ? 0.095 : 0.115))

  if (!compact && p.history.length) {
    const rows = p.history.slice(-6)
    ctx.direction = 'ltr'
    ctx.font = `400 ${w * 0.085}px "Readex Pro Variable"`
    rows.forEach((value, i) => {
      const x = cx + ((i % 3) - 1) * w * 0.26
      const y = tallyY + w * 0.27 + Math.floor(i / 3) * w * 0.14
      ctx.globalAlpha *= 0.8
      ctx.fillStyle = CHALK
      ctx.fillText(String(value), x, y)
      const half = ctx.measureText(String(value)).width / 2 + w * 0.02
      if (i < rows.length - 1) chalkLine(ctx, x - half, y + w * 0.012, x + half, y - w * 0.016, w * 0.009, CHALK, seed + i)
      ctx.globalAlpha /= 0.8
    })
  }
  ctx.restore()
}

function chalkLine(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: string,
  seed: number,
) {
  const rand = rng(seed + 400)
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  ctx.lineWidth = width
  ctx.beginPath()
  ctx.moveTo(x0, y0)
  const wobble = Math.hypot(x1 - x0, y1 - y0) * 0.03
  ctx.quadraticCurveTo((x0 + x1) / 2 + (rand() - 0.5) * wobble, (y0 + y1) / 2 + (rand() - 0.5) * wobble, x1, y1)
  ctx.stroke()
  ctx.restore()
}

/** A hand-drawn ring around the name of whoever is throwing. */
function chalkLoop(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  seed: number,
) {
  const rand = rng(seed + 700)
  const phase = rand() * 6
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  ctx.lineWidth = rx * 0.045
  ctx.beginPath()
  for (let i = 0; i <= 90; i++) {
    const a = -2.2 + (i / 90) * (Math.PI * 2 + 0.35)
    const k = 1 + 0.025 * Math.sin(a * 2 + phase) + (i / 90) * 0.06
    // Superellipse: hugs a word better than a plain oval.
    const c = Math.cos(a)
    const s = Math.sin(a)
    const x = cx + Math.sign(c) * Math.abs(c) ** 0.75 * rx * k
    const y = cy + Math.sign(s) * Math.abs(s) ** 0.85 * ry * k
    if (i) ctx.lineTo(x, y)
    else ctx.moveTo(x, y)
  }
  ctx.stroke()
  ctx.restore()
}
