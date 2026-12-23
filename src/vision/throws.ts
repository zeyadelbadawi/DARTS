import type { Point } from '../game/board'
import { fitLine, median, type Line } from './geometry'

/**
 * Throw detectors. All coordinates are divided by the frame width with the origin at the frame
 * centre, y pointing down, so results don't depend on the camera resolution. Time is in seconds.
 */
export interface Sample {
  t: number
  x: number
  y: number
  r: number
  edge: boolean
}

export interface ThrowDetector {
  update(sample: Sample | null, t: number): Point | null
  reset(): void
}

const at = (l: Line, t: number) => l.a + l.b * t

/**
 * Hold-and-flick: the player keeps the object in hand, aims, then jabs it towards the camera.
 * The dart goes where the hand was pointing just before the jab, plus the hand's sideways drift.
 */
export class FlickDetector implements ThrowDetector {
  private history: Sample[] = []
  private onset: Sample | null = null
  private peak = 0
  private calmSince: number | null = null
  private armed = true
  private firedAt = -Infinity

  reset() {
    this.history = []
    this.onset = null
    this.armed = true
    this.calmSince = null
    this.firedAt = -Infinity
  }

  update(s: Sample | null, t: number): Point | null {
    if (!s) {
      if (this.history.length && t - this.history[this.history.length - 1].t > 0.25) {
        this.history = []
        this.onset = null
      }
      return null
    }
    this.history.push(s)
    this.history = this.history.filter((h) => t - h.t < 1)
    let recent = this.history.filter((h) => t - h.t <= 0.12)
    // In dim rooms webcams drop to ~15 fps; three frames are still enough there.
    if (recent.length < 3) recent = this.history.slice(-3)
    if (recent.length < 3 || t - recent[0].t > 0.22) return null
    // d(ln r)/dt: relative growth, so it behaves the same near and far from the camera.
    const growth = fitLine(recent.map((h) => h.t), recent.map((h) => Math.log(h.r))).b

    if (!this.armed) {
      if (Math.abs(growth) < 0.6) this.calmSince ??= t
      else this.calmSince = null
      if (this.calmSince !== null && t - this.calmSince > 0.2 && t - this.firedAt > 0.7) this.armed = true
      return null
    }
    if (growth < 0.5) {
      this.onset = null
      this.peak = 0
      return null
    }
    this.onset ??= recent[0]
    this.peak = Math.max(this.peak, growth)
    const scale = s.r / this.onset.r
    if (this.peak < 1.5 || scale < 1.2) return null

    const start = this.onset
    const steady = this.history.filter((h) => h.t <= start.t - 0.03 && h.t >= start.t - 0.25)
    const aim = steady.length
      ? { x: median(steady.map((h) => h.x)), y: median(steady.map((h) => h.y)) }
      : { x: start.x, y: start.y }
    // Moving closer magnifies the position too; dividing by scale leaves only real sideways motion.
    const drift = { x: s.x / scale - start.x, y: s.y / scale - start.y }
    this.armed = false
    this.calmSince = null
    this.firedAt = t
    this.onset = null
    this.peak = 0
    return { x: aim.x + drift.x * 0.35, y: aim.y + drift.y * 0.35 }
  }
}

/** Typical webcam: ~70° horizontal field of view. Only used for the minimum-speed check. */
const FOCAL = 0.71
const GRAVITY = 981

/**
 * Real throw at a screen whose webcam faces the player. The object leaves the camera's view just
 * before it lands, so the hit is extrapolated: apparent size gives depth (Z = f·D / 2r), and the
 * path is extended to the screen plane Z = 0.
 *
 * Returns centimetres from the camera: x along the image, y up.
 */
export class FrontFlightDetector implements ThrowDetector {
  private path: Sample[] = []
  private lastSeen = -Infinity
  private blockedUntil = -Infinity

  constructor(public diameterCm: number) {}

  reset() {
    this.path = []
    this.blockedUntil = -Infinity
  }

  update(s: Sample | null, t: number): Point | null {
    if (t < this.blockedUntil) {
      this.path = []
      return null
    }
    if (s && !s.edge) {
      this.path.push(s)
      this.path = this.path.filter((p) => t - p.t < 0.8)
      this.lastSeen = t
      return this.solve(t, 0.05)
    }
    if (!this.path.length) return null
    // Reaching the border means it is about to pass the camera; otherwise allow one dropped frame.
    if (s?.edge || t - this.lastSeen > 0.05) {
      const hit = this.solve(t, 0.35)
      if (!hit) {
        if (t - this.lastSeen > 0.3) this.path = []
      }
      return hit
    }
    return null
  }

  private solve(now: number, maxTimeToHit: number): Point | null {
    const all = this.path
    if (all.length < 4) return null
    const inv = (p: Sample) => 1 / p.r // proportional to depth
    let from = all.length - 4
    const fit = () => {
      const part = all.slice(from)
      return fitLine(part.map((p) => p.t), part.map(inv), part.map((p) => p.r ** 2))
    }
    let depth = fit()
    // Extend back while the approach stays at constant speed, which drops the wind-up.
    while (from > 0) {
      const p = all[from - 1]
      if (inv(p) <= inv(all[from]) || Math.abs(at(depth, p.t) - inv(p)) > 0.15 * inv(p)) break
      from--
      depth = fit()
    }
    const flight = all.slice(from)
    const speed = -depth.b * ((FOCAL * this.diameterCm) / 2)
    if (speed < 170) return null
    const lastT = flight[flight.length - 1].t
    const hitT = -depth.a / depth.b
    if (hitT - lastT > maxTimeToHit || hitT - lastT < -0.03) return null

    const time = flight.map((p) => p.t)
    const weight = flight.map((p) => p.r ** 2)
    const cm = (value: number, p: Sample) => value * (this.diameterCm / 2) * at(depth, p.t)
    const x = fitLine(time, flight.map((p) => cm(p.x, p)), weight)
    const y = fitLine(
      time,
      flight.map((p) => cm(-p.y, p) + 0.5 * GRAVITY * (p.t - lastT) ** 2),
      weight,
    )
    this.path = []
    this.blockedUntil = now + 1
    return { x: at(x, hitT), y: at(y, hitT) - 0.5 * GRAVITY * (hitT - lastT) ** 2 }
  }
}

interface Kink {
  point: Point
  error: number
}

/**
 * Real throw seen by a second camera that watches the screen. The hit is the moment the path
 * breaks: before it the object travels away from the player, after it bounces, drops or stops.
 *
 * Returns the hit in the same normalised camera coordinates as the samples.
 */
export class ImpactDetector implements ThrowDetector {
  private path: Sample[] = []
  private pending: { best: Kink; checks: number } | null = null
  private lastSeen = -Infinity
  private blockedUntil = -Infinity

  /** `inside` tells whether a camera point lies on the calibrated screen. */
  constructor(private inside: (p: Point) => boolean) {}

  reset() {
    this.path = []
    this.pending = null
    this.blockedUntil = -Infinity
  }

  update(s: Sample | null, t: number): Point | null {
    if (t < this.blockedUntil) {
      this.path = []
      return null
    }
    if (s) {
      this.path.push(s)
      this.path = this.path.filter((p) => t - p.t < 0.6)
      this.lastSeen = t
      const kink = this.findKink()
      if (kink && (!this.pending || kink.error < this.pending.best.error)) {
        this.pending = { best: kink, checks: this.pending?.checks ?? 0 }
      }
      // Look at two more frames before committing: the best split is rarely the first that passes.
      if (this.pending && ++this.pending.checks > 2) return this.commit(this.pending.best.point, t)
      return null
    }
    if (t - this.lastSeen < 0.12) return null
    if (this.pending) return this.commit(this.pending.best.point, t)
    const vanished = this.vanishPoint()
    this.path = []
    return vanished && this.commit(vanished, t)
  }

  private commit(point: Point, t: number): Point {
    this.path = []
    this.pending = null
    this.blockedUntil = t + 1.2
    return point
  }

  private findKink(): Kink | null {
    const n = this.path.length
    if (n < 6) return null
    const before = this.path.slice(Math.max(0, n - 9), n - 3).slice(-5)
    const after = this.path.slice(n - 3)
    if (before.length < 3) return null
    const a = fit2d(before)
    const b = fit2d(after)
    const speed = Math.hypot(a.x.b, a.y.b)
    const dvx = b.x.b - a.x.b
    const dvy = b.y.b - a.y.b
    const change = Math.hypot(dvx, dvy)
    // Pulling the arm back also breaks the path, but there the object grows first and then shrinks.
    if (a.size.b > 0.5 || b.size.b < a.size.b - 0.5) return null
    const receding = a.size.b < -0.9
    if (speed < 0.35 && !receding) return null
    if (change < (receding ? 0.16 : 0.3) || change < speed * 0.5) return null
    // Letting go also breaks the path, but it speeds the object up; hitting something slows it down.
    const slower = Math.hypot(b.x.b, b.y.b) < speed * 0.8
    const stopsReceding = receding && b.size.b > a.size.b * 0.4
    if (!slower && !stopsReceding) return null

    const t0 = before[before.length - 1].t
    const t1 = after[0].t
    // Moment where the two paths come closest.
    const closest =
      -((at(b.x, 0) - at(a.x, 0)) * dvx + (at(b.y, 0) - at(a.y, 0)) * dvy) / (change * change)
    const t = Math.min(t1, Math.max(t0, closest))
    const point = { x: (at(a.x, t) + at(b.x, t)) / 2, y: (at(a.y, t) + at(b.y, t)) / 2 }
    if (!this.inside(point)) return null
    const gap = Math.hypot(at(a.x, t) - at(b.x, t), at(a.y, t) - at(b.y, t))
    return { point, error: residual(before, a) + residual(after, b) + gap }
  }

  /** The object flew at the screen and disappeared there (it stuck, or the bounce was too fast). */
  private vanishPoint(): Point | null {
    const tail = this.path.slice(-5)
    if (tail.length < 4) return null
    const f = fit2d(tail)
    if (Math.hypot(f.x.b, f.y.b) < 0.35 || f.size.b > 0.3) return null
    const last = tail[tail.length - 1]
    const step = (last.t - tail[0].t) / (tail.length - 1)
    const point = { x: at(f.x, last.t + step / 2), y: at(f.y, last.t + step / 2) }
    return this.inside(point) ? point : null
  }
}

function fit2d(s: Sample[]) {
  const t = s.map((p) => p.t)
  return {
    x: fitLine(t, s.map((p) => p.x)),
    y: fitLine(t, s.map((p) => p.y)),
    size: fitLine(t, s.map((p) => Math.log(p.r))),
  }
}

function residual(s: Sample[], f: { x: Line; y: Line }) {
  return Math.sqrt(
    s.reduce((e, p) => e + (p.x - at(f.x, p.t)) ** 2 + (p.y - at(f.y, p.t)) ** 2, 0) / s.length,
  )
}
