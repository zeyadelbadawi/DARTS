import { describe, expect, it } from 'vitest'
import { isUsableQuad, project, solveHomography } from '../src/vision/geometry'
import { FlickDetector, FrontFlightDetector, ImpactDetector, type Sample } from '../src/vision/throws'
import { BlobTracker, colorFromRgb, sampleColor } from '../src/vision/tracker'

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}
const noise = (rand: () => number, amount: number) => (rand() + rand() + rand() - 1.5) * amount

type Disc = [x: number, y: number, r: number, color: [number, number, number]]
function frame(w: number, h: number, discs: Disc[], seed = 1) {
  const rand = rng(seed)
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let c = [120, 115, 108]
      for (const [dx, dy, r, color] of discs) if ((x - dx) ** 2 + (y - dy) ** 2 <= r * r) c = color
      const i = (y * w + x) * 4
      for (let k = 0; k < 3; k++) data[i + k] = c[k] + noise(rand, 16)
      data[i + 3] = 255
    }
  return data
}
const RED: [number, number, number] = [200, 35, 40]
const SKIN: [number, number, number] = [214, 160, 130]

describe('homography', () => {
  it('maps the corners and interior points', () => {
    const cam = [{ x: 0.2, y: 0.25 }, { x: 0.75, y: 0.18 }, { x: 0.8, y: 0.7 }, { x: 0.15, y: 0.66 }]
    const screen = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
    const h = solveHomography(cam, screen)!
    const inverse = solveHomography(screen, cam)!
    cam.forEach((p, i) => {
      expect(project(h, p).x).toBeCloseTo(screen[i].x, 6)
      expect(project(h, p).y).toBeCloseTo(screen[i].y, 6)
    })
    const back = project(h, project(inverse, { x: 0.3, y: 0.6 }))
    expect(back.x).toBeCloseTo(0.3, 6)
    expect(isUsableQuad(cam)).toBe(true)
    expect(isUsableQuad([cam[0], cam[2], cam[1], cam[3]])).toBe(false)
  })
})

describe('BlobTracker', () => {
  it('finds the object and its size, ignoring skin', () => {
    const t = new BlobTracker(colorFromRgb(...RED))
    const blob = t.update(frame(320, 180, [[200, 60, 40, SKIN], [100, 90, 14, RED]]), 320, 180)!
    expect(blob.x).toBeCloseTo(100, 0)
    expect(blob.y).toBeCloseTo(90, 0)
    expect(Math.abs(blob.r - 14)).toBeLessThan(1)
  })
  it('returns null without a match', () => {
    const t = new BlobTracker(colorFromRgb(...RED))
    expect(t.update(frame(320, 180, [[200, 60, 40, SKIN]]), 320, 180)).toBeNull()
  })
  it('learns a colour, and refuses grey', () => {
    const f = frame(320, 180, [[100, 90, 14, [40, 90, 210]]])
    const model = sampleColor(f, 320, 180, 100, 90, 10)!
    expect(new BlobTracker(model).update(f, 320, 180)!.x).toBeCloseTo(100, 0)
    expect(sampleColor(f, 320, 180, 250, 90, 10)).toBeNull()
  })
  it('stops seeing static objects of the same colour when watching a screen', () => {
    const t = new BlobTracker(colorFromRgb(...RED), true)
    const fixed: Disc = [250, 90, 25, RED]
    for (let i = 0; i < 45; i++) t.update(frame(320, 180, [fixed], i), 320, 180)
    const blob = t.update(frame(320, 180, [fixed, [80, 60, 8, RED]], 99), 320, 180)!
    expect(blob.x).toBeCloseTo(80, 0)
  })
})

function feed(detector: { update(s: Sample | null, t: number): unknown }, samples: (Sample | null)[], fps = 30) {
  const hits: { hit: { x: number; y: number }; t: number }[] = []
  samples.forEach((s, i) => {
    const hit = detector.update(s, i / fps)
    if (hit) hits.push({ hit: hit as { x: number; y: number }, t: i / fps })
  })
  return hits
}

describe('FlickDetector', () => {
  const run = (jab: number, seed = 3, fps = 30) => {
    const rand = rng(seed)
    const out: Sample[] = []
    for (let i = 0; i < fps * 3; i++) {
      const t = i / fps
      const push = Math.max(0, Math.min(1, (t - 1.5) / 0.22)) - Math.max(0, Math.min(1, (t - 1.9) / 0.4))
      const scale = 1 + jab * push
      out.push({ t, x: 0.1 * scale + noise(rand, 0.002), y: -0.05 * scale + noise(rand, 0.002), r: 0.04 * scale * (1 + noise(rand, 0.02)), edge: false })
    }
    return feed(new FlickDetector(), out, fps)
  }
  it.each([15, 30, 60])('fires once at the aimed point at %i fps', (fps) => {
    for (let seed = 1; seed < 20; seed++) {
      const hits = run(0.6, seed, fps)
      expect(hits).toHaveLength(1)
      expect(Math.abs(hits[0].hit.x - 0.1)).toBeLessThan(0.008)
      expect(Math.abs(hits[0].hit.y + 0.05)).toBeLessThan(0.008)
    }
  })
  it('ignores a still or barely moving hand', () => {
    for (let seed = 1; seed < 20; seed++) expect(run(0.08, seed)).toHaveLength(0)
  })
})

describe('FrontFlightDetector', () => {
  const D = 6.5
  /** Ball thrown from `z0` cm away, landing at `target` (cm from the camera). */
  const flight = (target: { x: number; y: number }, seed: number, fps: number) => {
    const rand = rng(seed)
    const speed = 550
    const z0 = 190
    const T = z0 / speed
    const from = { x: 12, y: -20 }
    const vy = (target.y - from.y) / T + 0.5 * 981 * T
    const out: (Sample | null)[] = []
    for (let i = 0; i < fps * 2; i++) {
      const t = i / fps
      const f = Math.max(0, t - 1)
      const z = z0 - speed * f
      const x = from.x + ((target.x - from.x) * f) / T
      const y = from.y + vy * f - 0.5 * 981 * f * f
      const [u, v, r] = [(0.71 * x) / z, (-0.71 * y) / z, (0.71 * D) / 2 / z]
      const visible = z > 0 && Math.abs(u) + r < 0.5 && Math.abs(v) + r < 0.28
      out.push(visible ? { t, x: u + noise(rand, 0.001), y: v + noise(rand, 0.001), r: r * (1 + noise(rand, 0.04)), edge: false } : null)
    }
    return out
  }
  for (const fps of [30, 60])
    it(`extrapolates the landing point at ${fps} fps`, () => {
      const errors: number[] = []
      for (let seed = 1; seed <= 40; seed++) {
        const target = { x: -8 + (seed % 5) * 4, y: -6 - (seed % 4) * 3 }
        const hits = feed(new FrontFlightDetector(D), flight(target, seed, fps), fps)
        expect(hits).toHaveLength(1)
        errors.push(Math.hypot(hits[0].hit.x - target.x, hits[0].hit.y - target.y))
      }
      errors.sort((a, b) => a - b)
      console.log(`front ${fps}fps median ${errors[20].toFixed(1)}cm p90 ${errors[36].toFixed(1)}cm`)
      expect(errors[20]).toBeLessThan(3)
    })
  it('ignores a hand that waves and leaves the frame', () => {
    const out: (Sample | null)[] = []
    for (let i = 0; i < 60; i++) out.push(i < 40 ? { t: i / 30, x: i * 0.01, y: 0, r: 0.04, edge: false } : null)
    expect(feed(new FrontFlightDetector(D), out)).toHaveLength(0)
  })
})

describe('ImpactDetector', () => {
  const inside = (p: { x: number; y: number }) => Math.abs(p.x) < 0.3 && Math.abs(p.y) < 0.2
  const throwAt = (target: { x: number; y: number }, seed: number, after: 'bounce' | 'stick' | 'vanish', fps = 30) => {
    const rand = rng(seed)
    const phase = rand() / fps
    const T = 0.33
    const from = { x: 0.35, y: 0.25 }
    const out: (Sample | null)[] = []
    for (let i = 0; i < fps * 2.5; i++) {
      const t = i / fps
      const f = t - 1 - phase
      let p: { x: number; y: number; r: number } | null
      if (f < 0) {
        // Wind-up: pull towards the camera, then forward.
        const back = Math.max(0, 1 - Math.abs(f + 0.2) / 0.2)
        p = { x: from.x + 0.04 * back, y: from.y, r: 0.03 * (1 + 0.3 * back) }
      } else if (f < T) {
        const k = f / T
        p = { x: from.x + (target.x - from.x) * k, y: from.y + (target.y - from.y) * k - 0.08 * k * (1 - k), r: 0.03 / (1 + 1.4 * k) }
      } else if (after === 'vanish') p = null
      else if (after === 'stick') p = { ...target, r: 0.0125 }
      else {
        const g = f - T
        p = { x: target.x + 0.12 * g, y: target.y + 1.6 * g * g, r: 0.0125 * (1 + 0.8 * g) }
        if (p.y > 0.28) p = null
      }
      out.push(p && { t, x: p.x + noise(rand, 0.0012), y: p.y + noise(rand, 0.0012), r: p.r * (1 + noise(rand, 0.05)), edge: false })
    }
    return out
  }
  for (const kind of ['bounce', 'stick', 'vanish'] as const)
    for (const fps of [30, 60])
      it(`locates a ${kind} at ${fps} fps, once per throw`, () => {
        const errors: number[] = []
        for (let seed = 1; seed <= 40; seed++) {
          const target = { x: -0.2 + (seed % 7) * 0.05, y: -0.14 + (seed % 5) * 0.05 }
          const hits = feed(new ImpactDetector(inside), throwAt(target, seed, kind, fps), fps)
          expect(hits, `seed ${seed}`).toHaveLength(1)
          errors.push(Math.hypot(hits[0].hit.x - target.x, hits[0].hit.y - target.y))
        }
        errors.sort((a, b) => a - b)
        console.log(`impact ${kind} ${fps}fps median ${errors[20].toFixed(4)} p90 ${errors[36].toFixed(4)} (frame widths)`)
        expect(errors[20]).toBeLessThan(kind === 'vanish' ? 0.02 : 0.006)
        expect(errors[36]).toBeLessThan(kind === 'vanish' ? 0.04 : 0.012)
      })
})
