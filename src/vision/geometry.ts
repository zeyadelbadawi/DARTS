import type { Point } from '../game/board'

export type Homography = number[]

/** Homography mapping 4 source points onto 4 destination points (row-major 3×3, h33 = 1). */
export function solveHomography(src: Point[], dst: Point[]): Homography | null {
  const m: number[][] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i]
    const { x: u, y: v } = dst[i]
    m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
    m.push([0, 0, 0, x, y, 1, -v * x, -v * y, v])
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col
    for (let row = col + 1; row < 8; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row
    if (Math.abs(m[pivot][col]) < 1e-9) return null
    ;[m[col], m[pivot]] = [m[pivot], m[col]]
    for (let row = 0; row < 8; row++) {
      if (row === col) continue
      const f = m[row][col] / m[col][col]
      for (let k = col; k < 9; k++) m[row][k] -= f * m[col][k]
    }
  }
  return [...m.map((row, i) => row[8] / row[i]), 1]
}

export function project(h: Homography, { x, y }: Point): Point {
  const w = h[6] * x + h[7] * y + h[8]
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w }
}

/** True when the four points, in order, form a convex quad with a usable area. */
export function isUsableQuad(q: Point[], minArea = 0.01): boolean {
  let sign = 0
  let area = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const b = q[(i + 1) % 4]
    const c = q[(i + 2) % 4]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (cross === 0 || (sign && Math.sign(cross) !== sign)) return false
    sign = Math.sign(cross)
    area += a.x * b.y - b.x * a.y
  }
  return Math.abs(area) / 2 >= minArea
}

export interface Line {
  /** value at t = 0 */
  a: number
  /** slope */
  b: number
}

/** Weighted least-squares line. */
export function fitLine(t: number[], v: number[], w?: number[]): Line {
  let sw = 0
  let st = 0
  let sv = 0
  for (let i = 0; i < t.length; i++) {
    const wi = w ? w[i] : 1
    sw += wi
    st += wi * t[i]
    sv += wi * v[i]
  }
  const mt = st / sw
  const mv = sv / sw
  let num = 0
  let den = 0
  for (let i = 0; i < t.length; i++) {
    const wi = w ? w[i] : 1
    num += wi * (t[i] - mt) * (v[i] - mv)
    den += wi * (t[i] - mt) ** 2
  }
  const b = den > 1e-12 ? num / den : 0
  return { a: mv - b * mt, b }
}

export const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}
