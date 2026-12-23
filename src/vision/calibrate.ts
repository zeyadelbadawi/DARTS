import type { Point } from '../game/board'
import type { Frame, VisionEngine } from './engine'
import { isUsableQuad, project, solveHomography, type Homography } from './geometry'

/** Marker positions as fractions of the window: four corners clockwise, then the centre as a check. */
export const MARKERS: Point[] = [
  { x: 0.12, y: 0.14 },
  { x: 0.88, y: 0.14 },
  { x: 0.88, y: 0.86 },
  { x: 0.12, y: 0.86 },
  { x: 0.5, y: 0.5 },
]

export interface Calibration {
  /** Camera sample coordinates → window fractions */
  toScreen: Homography
  /** The screen's outline in camera coordinates, for the preview */
  outline: Point[]
  /** Window size it was made for; any change invalidates it */
  size: string
}

export const windowSize = () => `${innerWidth}x${innerHeight}`

/** Camera, driver and display add up to roughly 100–300 ms between drawing a marker and seeing it. */
const SETTLE_MS = 550
const AVERAGE_FRAMES = 4

export class CalibrationError extends Error {}

export async function calibrate(engine: VisionEngine, show: (marker: number | null) => void): Promise<Calibration> {
  show(null)
  // Extra time on black so auto-exposure stops moving.
  const dark = await capture(engine, 1300)
  const seen: Point[] = []
  for (let i = 0; i < MARKERS.length; i++) {
    show(i)
    const lit = await capture(engine, SETTLE_MS)
    const spot = brightSpot(dark, lit)
    if (!spot) throw new CalibrationError(`الكاميرا ماشافتش النقطة رقم ${i + 1}. خلّي الشاشة كلها باينة في الكاميرا ووطّي النور شوية.`)
    seen.push(spot)
  }
  return fromCorners(seen.slice(0, 4), seen[4])
}

/** Builds a calibration from the four markers as seen by the camera. */
export function fromCorners(corners: Point[], centre?: Point): Calibration {
  const target = MARKERS.slice(0, 4)
  const toScreen = isUsableQuad(corners, 0.004) ? solveHomography(corners, target) : null
  const toCamera = toScreen && solveHomography(target, corners)
  if (!toScreen || !toCamera) throw new CalibrationError('الشاشة صغيرة أو مايلة قوي في الكاميرا. قرّب الكاميرا أو عدّل زاويتها.')
  if (centre) {
    const check = project(toScreen, centre)
    if (Math.hypot(check.x - MARKERS[4].x, check.y - MARKERS[4].y) > 0.04)
      throw new CalibrationError('القياس مش مظبوط. ثبّت الكاميرا كويس وعيد الظبط.')
  }
  const outline = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }].map((p) => project(toCamera, p))
  return { toScreen, outline, size: windowSize() }
}

interface Luma {
  values: Float32Array
  width: number
  height: number
}

function capture(engine: VisionEngine, settle: number): Promise<Luma> {
  return new Promise((resolve, reject) => {
    const from = performance.now() + settle
    let sum: Luma | null = null
    let count = 0
    const stop = engine.listen((_, __, frame: Frame) => {
      if (performance.now() < from) return
      const n = frame.width * frame.height
      sum ??= { values: new Float32Array(n), width: frame.width, height: frame.height }
      for (let i = 0; i < n; i++) sum.values[i] += frame.data[i * 4 + 1] / AVERAGE_FRAMES
      if (++count < AVERAGE_FRAMES) return
      finish()
      resolve(sum)
    })
    const timer = setTimeout(() => {
      finish()
      reject(new CalibrationError('الكاميرا وقفت. اتأكد إنها موصلة وجرّب تاني.'))
    }, settle + 4000)
    function finish() {
      clearTimeout(timer)
      stop()
    }
  })
}

/** Centre of the area that got brighter, in sample coordinates. */
export function brightSpot(dark: Luma, lit: Luma): Point | null {
  const { width, height } = dark
  let peak = 0
  const n = width * height
  const diff = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    diff[i] = lit.values[i] - dark.values[i]
    if (diff[i] > peak) peak = diff[i]
  }
  if (peak < 25) return null
  const collect = (cx: number, cy: number, reach: number) => {
    let sum = 0
    let sx = 0
    let sy = 0
    let count = 0
    for (let y = Math.max(0, Math.floor(cy - reach)); y < Math.min(height, cy + reach); y++)
      for (let x = Math.max(0, Math.floor(cx - reach)); x < Math.min(width, cx + reach); x++) {
        const d = diff[y * width + x]
        if (d < peak * 0.5) continue
        sum += d
        sx += d * x
        sy += d * y
        count++
      }
    return { x: sx / sum, y: sy / sum, count }
  }
  let spot = collect(width / 2, height / 2, width)
  // Tighten around the first estimate so reflections elsewhere don't pull it off centre.
  for (let i = 0; i < 3 && spot.count; i++) spot = collect(spot.x, spot.y, width * 0.08)
  if (spot.count < 4) return null
  return { x: (spot.x + 0.5) / width - 0.5, y: (spot.y + 0.5 - height / 2) / width }
}
