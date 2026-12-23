/**
 * Colour blob tracker. Works on raw RGBA so it can be unit-tested without a browser.
 *
 * A pixel matches when its chroma points in the same direction as the target colour (hue) and is
 * saturated enough relative to its brightness. Comparing direction instead of raw RGB keeps the
 * match stable when the object moves between light and shadow.
 */
export interface ColorModel {
  /** Unit chroma direction */
  cb: number
  cr: number
  /** Saturation of the reference colour */
  sat: number
  /** CSS colour, for the UI */
  css: string
}

export interface Blob {
  x: number
  y: number
  /** Half-width of the narrow axis. Motion blur stretches the long axis, so this stays true to size. */
  r: number
  area: number
  /** Touches the frame border, so its position and size can't be trusted */
  edge: boolean
}

const HUE_COS = Math.cos((21 * Math.PI) / 180)
const STATIC_FRAMES = 40

function chroma(r: number, g: number, b: number) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b
  const cb = (b - y) * 0.564
  const cr = (r - y) * 0.713
  const len = Math.hypot(cb, cr)
  return { cb, cr, len, sat: len / (y + 30) }
}

export function colorFromRgb(r: number, g: number, b: number): ColorModel {
  const c = chroma(r, g, b)
  const len = c.len || 1
  return {
    cb: c.cb / len,
    cr: c.cr / len,
    sat: c.sat,
    css: `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`,
  }
}

/** Learns the object's colour from a disc of the frame. Null when the area is too grey to track. */
export function sampleColor(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
): ColorModel | null {
  const px: { r: number; g: number; b: number; sat: number }[] = []
  for (let y = Math.max(0, Math.floor(cy - radius)); y < Math.min(height, cy + radius); y++) {
    for (let x = Math.max(0, Math.floor(cx - radius)); x < Math.min(width, cx + radius); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > radius * radius) continue
      const i = (y * width + x) * 4
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
      px.push({ r, g, b, sat: chroma(r, g, b).sat })
    }
  }
  if (!px.length) return null
  // The most saturated half is the object itself; fingers and highlights fall in the other half.
  px.sort((a, b) => b.sat - a.sat)
  const top = px.slice(0, Math.ceil(px.length / 2))
  const mean = (k: 'r' | 'g' | 'b') => top.reduce((s, p) => s + p[k], 0) / top.length
  const model = colorFromRgb(mean('r'), mean('g'), mean('b'))
  return model.sat >= 0.17 ? model : null
}

export class BlobTracker {
  private mask = new Uint8Array(0)
  private stack = new Int32Array(0)
  private still = new Uint8Array(0)
  private last: { x: number; y: number; r: number; age: number } | null = null

  constructor(
    public color: ColorModel,
    /** Ignore matching pixels that never change, e.g. the red beds of a board the camera is watching. */
    private ignoreStatic = false,
  ) {}

  reset() {
    this.last = null
    this.still.fill(0)
  }

  update(data: Uint8ClampedArray, width: number, height: number): Blob | null {
    const n = width * height
    if (this.mask.length !== n) {
      this.mask = new Uint8Array(n)
      this.stack = new Int32Array(n)
      this.still = new Uint8Array(n)
    }
    this.fillMask(data, n)

    const minArea = Math.max(9, n * 0.00007)
    let best: Blob | null = null
    let bestScore = 0
    for (let i = 0; i < n; i++) {
      if (!this.mask[i]) continue
      const blob = this.flood(i, width, height)
      if (blob.area < minArea) continue
      const score = this.rate(blob, width)
      if (score > bestScore) {
        best = blob
        bestScore = score
      }
    }
    if (best) this.last = { x: best.x, y: best.y, r: best.r, age: 0 }
    else if (this.last && ++this.last.age > 8) this.last = null
    return best
  }

  private fillMask(data: Uint8ClampedArray, n: number) {
    const { cb, cr, sat } = this.color
    const minSat = Math.max(0.14, sat * 0.5)
    const { mask, still, ignoreStatic } = this
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = data[p]
      const g = data[p + 1]
      const b = data[p + 2]
      const y = 0.299 * r + 0.587 * g + 0.114 * b
      const u = (b - y) * 0.564
      const v = (r - y) * 0.713
      const len = Math.sqrt(u * u + v * v)
      let on = len > 13 && len > minSat * (y + 30) && u * cb + v * cr > HUE_COS * len ? 1 : 0
      if (ignoreStatic) {
        if (on) {
          if (still[i] < 255) still[i]++
          if (still[i] > STATIC_FRAMES) on = 0
        } else still[i] = still[i] > 3 ? still[i] - 3 : 0
      }
      mask[i] = on
    }
  }

  /** Consumes one connected component from the mask and measures it. */
  private flood(start: number, width: number, height: number): Blob {
    const { mask, stack } = this
    let top = 0
    stack[top++] = start
    mask[start] = 0
    let area = 0
    let sx = 0
    let sy = 0
    let sxx = 0
    let syy = 0
    let sxy = 0
    let edge = false
    while (top) {
      const i = stack[--top]
      const x = i % width
      const y = (i - x) / width
      area++
      sx += x
      sy += y
      sxx += x * x
      syy += y * y
      sxy += x * y
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) edge = true
      if (x > 0 && mask[i - 1]) (mask[i - 1] = 0), (stack[top++] = i - 1)
      if (x < width - 1 && mask[i + 1]) (mask[i + 1] = 0), (stack[top++] = i + 1)
      if (y > 0 && mask[i - width]) (mask[i - width] = 0), (stack[top++] = i - width)
      if (y < height - 1 && mask[i + width]) (mask[i + width] = 0), (stack[top++] = i + width)
    }
    const x = sx / area
    const y = sy / area
    const vx = sxx / area - x * x
    const vy = syy / area - y * y
    const vxy = sxy / area - x * y
    const minor = (vx + vy) / 2 - Math.sqrt(((vx - vy) / 2) ** 2 + vxy * vxy)
    // For a solid disc the variance along any axis is r²/4.
    return { x, y, r: Math.max(1, 2 * Math.sqrt(Math.max(0, minor))), area, edge }
  }

  /** Bigger is better, but stay with the object already being followed. */
  private rate(blob: Blob, width: number): number {
    if (!this.last) return blob.area
    const reach = width * (0.12 + 0.05 * this.last.age) + this.last.r
    const distance = Math.hypot(blob.x - this.last.x, blob.y - this.last.y)
    return blob.area * Math.exp(-((distance / reach) ** 2))
  }
}
