import { isDouble, scorePoint, type Hit, type Point } from './board'

export type GameKind = '301' | '501' | 'high' | 'clock'

export interface MatchConfig {
  kind: GameKind
  doubleOut: boolean
  players: { name: string; color: string }[]
}

export const HIGH_SCORE_ROUNDS = 7
export const DARTS_PER_VISIT = 3
/** Around the clock: 1 → 20, then any bull. */
const CLOCK_TARGETS = [...Array.from({ length: 20 }, (_, i) => i + 1), 25]

export type MatchEvent = { type: 'dart'; id: number; point: Point } | { type: 'next' }

export interface Dart {
  id: number
  point: Point
  hit: Hit
}

export interface Visit {
  darts: Dart[]
  total: number
  bust: boolean
  /** Score left on the slate after this visit */
  after: number
}

export interface PlayerState {
  name: string
  color: string
  /** Remaining (x01), total (high) or number of targets cleared (clock) */
  score: number
  visits: Visit[]
  dartsThrown: number
  pointsScored: number
}

export interface MatchState {
  players: PlayerState[]
  current: number
  darts: Dart[]
  bust: boolean
  /** The visit is finished; waiting for a `next` event. */
  turnOver: boolean
  /** Player indexes. More than one means a tie. Null while playing. */
  winners: number[] | null
}

const isX01 = (kind: GameKind) => kind === '301' || kind === '501'

/** The match is a pure function of its event log, which makes undo and correction trivial. */
export function replay(config: MatchConfig, events: MatchEvent[]): MatchState {
  const start = isX01(config.kind) ? Number(config.kind) : 0
  const players: PlayerState[] = config.players.map((p) => ({
    ...p,
    score: start,
    visits: [],
    dartsThrown: 0,
    pointsScored: 0,
  }))
  let current = 0
  let visitStart = start
  let darts: Dart[] = []
  let bust = false
  let turnOver = false
  let winners: number[] | null = null

  for (const event of events) {
    if (winners) break
    if (event.type === 'next') {
      if (!turnOver) continue
      current = (current + 1) % players.length
      visitStart = players[current].score
      darts = []
      bust = false
      turnOver = false
      continue
    }
    if (turnOver) continue

    const p = players[current]
    const hit = scorePoint(event.point)
    darts = [...darts, { id: event.id, point: event.point, hit }]
    p.dartsThrown++

    let finished = false
    if (isX01(config.kind)) {
      const left = p.score - hit.score
      const badFinish = config.doubleOut && (left === 1 || (left === 0 && !isDouble(hit)))
      if (left < 0 || badFinish) {
        bust = true
        p.score = visitStart
      } else {
        p.score = left
        finished = left === 0
      }
    } else if (config.kind === 'high') {
      p.score += hit.score
    } else if (hit.sector === CLOCK_TARGETS[p.score]) {
      p.score++
      finished = p.score === CLOCK_TARGETS.length
    }

    turnOver = finished || bust || darts.length === DARTS_PER_VISIT
    if (turnOver) {
      const total = bust ? 0 : darts.reduce((sum, d) => sum + d.hit.score, 0)
      p.pointsScored += total
      p.visits = [...p.visits, { darts, total, bust, after: p.score }]
    }
    if (finished) winners = [current]
    else if (
      turnOver &&
      config.kind === 'high' &&
      players.every((q) => q.visits.length === HIGH_SCORE_ROUNDS)
    ) {
      const best = Math.max(...players.map((q) => q.score))
      winners = players.flatMap((q, i) => (q.score === best ? [i] : []))
    }
  }
  return { players, current, darts, bust, turnOver, winners }
}

/** Removes the last dart, along with any turn change that followed it. */
export function undo(events: MatchEvent[]): MatchEvent[] {
  const last = events.findLastIndex((e) => e.type === 'dart')
  return last < 0 ? events : events.slice(0, last)
}

export function average(p: PlayerState): number {
  const darts = p.visits.reduce((n, v) => n + v.darts.length, 0)
  return darts ? (p.pointsScored / darts) * 3 : 0
}

/** What the player is aiming for right now, or null when nothing specific applies. */
export function targetText(config: MatchConfig, p: PlayerState): string | null {
  if (config.kind === 'clock') {
    const target = CLOCK_TARGETS[p.score]
    return target === undefined ? null : target === 25 ? 'البول' : String(target)
  }
  if (isX01(config.kind) && config.doubleOut && p.score > 0) {
    if (p.score === 50) return 'بول 50'
    if (p.score <= 40 && p.score % 2 === 0) return `دبل ${p.score / 2}`
  }
  return null
}
