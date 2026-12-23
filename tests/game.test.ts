import { describe, expect, it } from 'vitest'
import { R, SECTORS, scorePoint, type Point } from '../src/game/board'
import { HIGH_SCORE_ROUNDS, replay, undo, type GameKind, type MatchEvent } from '../src/game/match'

const polar = (sector: number, r: number): Point => {
  const a = (SECTORS.indexOf(sector as never) / 20) * Math.PI * 2
  return { x: Math.sin(a) * r, y: Math.cos(a) * r }
}
const S = (n: number) => polar(n, 130)
const D = (n: number) => polar(n, 166)
const T = (n: number) => polar(n, 103)
const OUT = { x: 200, y: 0 }

function play(kind: GameKind, doubleOut: boolean, points: Point[]) {
  const config = { kind, doubleOut, players: [{ name: 'زياد', color: '' }, { name: 'عبد الله', color: '' }] }
  const events: MatchEvent[] = []
  points.forEach((point, id) => {
    if (replay(config, events).turnOver) events.push({ type: 'next' })
    events.push({ type: 'dart', id, point })
  })
  return { config, events, state: replay(config, events) }
}

describe('scorePoint', () => {
  it('scores every bed of every sector', () => {
    for (const n of SECTORS) {
      expect(scorePoint(S(n))).toMatchObject({ ring: 'single', score: n })
      expect(scorePoint(D(n))).toMatchObject({ ring: 'double', score: n * 2 })
      expect(scorePoint(T(n))).toMatchObject({ ring: 'treble', score: n * 3 })
    }
  })
  it('scores bulls and misses', () => {
    expect(scorePoint({ x: 0, y: 0 }).score).toBe(50)
    expect(scorePoint({ x: 10, y: 0 }).score).toBe(25)
    expect(scorePoint({ x: R.doubleOut + 0.1, y: 0 }).ring).toBe('miss')
    expect(scorePoint({ x: NaN, y: 0 }).ring).toBe('miss')
  })
  it('switches sector at the wire', () => {
    const at = (deg: number) => scorePoint({ x: Math.sin((deg * Math.PI) / 180) * 130, y: Math.cos((deg * Math.PI) / 180) * 130 }).sector
    expect([at(8.9), at(9.1), at(-8.9), at(-9.1)]).toEqual([20, 1, 20, 5])
  })
})

describe('match', () => {
  it('alternates players after three darts', () => {
    const { state } = play('501', true, [T(20), T(20), T(20), S(1)])
    expect(state.players[0].score).toBe(321)
    expect(state.current).toBe(1)
    expect(state.players[1].score).toBe(500)
  })
  it('restores the score on a bust', () => {
    const { state } = play('301', false, [T(20), T(20), T(20), OUT, OUT, OUT, T(20), T(20), S(5)])
    expect(state.bust).toBe(true)
    expect(state.turnOver).toBe(true)
    expect(state.players[0].score).toBe(121)
  })
  it('requires a double to finish when enabled', () => {
    const lead = [T(20), T(20), T(20), OUT, OUT, OUT]
    expect(play('301', true, [...lead, T(20), S(1), S(20), OUT, OUT, OUT, D(20)]).state.winners).toEqual([0])
    expect(play('301', true, [...lead, T(20), S(1), S(20), OUT, OUT, OUT, S(20), S(20)]).state.bust).toBe(true)
    expect(play('301', false, [...lead, T(20), S(1), S(20), OUT, OUT, OUT, S(20), S(20)]).state.winners).toEqual([0])
  })
  it('undoes across a turn change', () => {
    const { config, events } = play('501', false, [S(1), S(1), S(1)])
    const back = replay(config, undo([...events, { type: 'next' }]))
    expect(back.current).toBe(0)
    expect(back.darts).toHaveLength(2)
  })
  it('ends high score after equal rounds and reports ties', () => {
    const { state } = play('high', false, Array.from({ length: HIGH_SCORE_ROUNDS * 6 }, () => S(20)))
    expect(state.winners).toEqual([0, 1])
  })
  it('walks around the clock in order', () => {
    const { state } = play('clock', false, [S(1), S(3), D(2)])
    expect(state.players[0].score).toBe(2)
  })
})
