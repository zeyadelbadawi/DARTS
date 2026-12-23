import { average, type MatchState } from './match'

export interface PlayerRecord {
  name: string
  games: number
  wins: number
  bestVisit: number
  /** Three-dart average of the best match */
  bestAverage: number
}

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`nishan:${key}`)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

export function save(key: string, value: unknown) {
  try {
    localStorage.setItem(`nishan:${key}`, JSON.stringify(value))
  } catch {
    // Private mode or a full quota: the game still works, it just won't remember.
  }
}

export function loadRecords(): PlayerRecord[] {
  return load<PlayerRecord[]>('records', []).sort((a, b) => b.wins - a.wins || b.bestAverage - a.bestAverage)
}

export function recordMatch(state: MatchState) {
  const winner = state.players.length > 1 && state.winners?.length === 1 ? state.winners[0] : null
  const records = new Map(loadRecords().map((r) => [r.name, r]))
  state.players.forEach((p, i) => {
    const r = records.get(p.name) ?? { name: p.name, games: 0, wins: 0, bestVisit: 0, bestAverage: 0 }
    records.set(p.name, {
      name: p.name,
      games: r.games + 1,
      wins: r.wins + (winner === i ? 1 : 0),
      bestVisit: Math.max(r.bestVisit, ...p.visits.map((v) => v.total)),
      bestAverage: Math.max(r.bestAverage, average(p)),
    })
  })
  save('records', [...records.values()])
}
