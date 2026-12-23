/** Board geometry in millimetres (WDF/PDC regulation). Origin = bull centre, +x right, +y up. */
export interface Point {
  x: number
  y: number
}

export const SECTORS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5] as const

export const R = {
  bull: 6.35,
  outerBull: 15.9,
  trebleIn: 99,
  trebleOut: 107,
  doubleIn: 162,
  doubleOut: 170,
  board: 225.5,
} as const

export type Ring = 'miss' | 'single' | 'double' | 'treble' | 'outerBull' | 'bull'

export interface Hit {
  ring: Ring
  /** 1–20, 25 for either bull, 0 for a miss */
  sector: number
  score: number
}

export const MISS: Hit = { ring: 'miss', sector: 0, score: 0 }

export function scorePoint({ x, y }: Point): Hit {
  const r = Math.hypot(x, y)
  if (!(r <= R.doubleOut)) return MISS
  if (r <= R.bull) return { ring: 'bull', sector: 25, score: 50 }
  if (r <= R.outerBull) return { ring: 'outerBull', sector: 25, score: 25 }

  const clockwiseFromTop = (Math.atan2(x, y) + Math.PI * 2) % (Math.PI * 2)
  const sector = SECTORS[Math.floor((clockwiseFromTop / (Math.PI * 2)) * 20 + 0.5) % 20]
  if (r >= R.trebleIn && r <= R.trebleOut) return { ring: 'treble', sector, score: sector * 3 }
  if (r >= R.doubleIn) return { ring: 'double', sector, score: sector * 2 }
  return { ring: 'single', sector, score: sector }
}

export function isDouble(hit: Hit) {
  return hit.ring === 'double' || hit.ring === 'bull'
}

export function hitLabel(hit: Hit): string {
  switch (hit.ring) {
    case 'miss':
      return 'بره'
    case 'bull':
      return 'بول 50'
    case 'outerBull':
      return 'بول 25'
    case 'double':
      return `دبل ${hit.sector}`
    case 'treble':
      return `تربل ${hit.sector}`
    default:
      return String(hit.sector)
  }
}
