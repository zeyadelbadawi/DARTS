import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { setMuted, sound } from '../audio'
import { hitLabel, type Point } from '../game/board'
import {
  average,
  DARTS_PER_VISIT,
  HIGH_SCORE_ROUNDS,
  replay,
  targetText,
  undo,
  type Dart,
  type MatchConfig,
  type MatchEvent,
  type MatchState,
} from '../game/match'
import type { DartScene } from '../scene/DartScene'
import { clashesWithBoard, PLAYER_COLORS, type Settings } from '../settings'
import { windowSize, type Calibration } from '../vision/calibrate'
import type { VisionEngine } from '../vision/engine'
import { CameraView } from './CameraView'
import { toggleFullscreen } from './fullscreen'
import { Icon } from './Icon'
import { useThrows } from './useThrows'

interface Props {
  scene: DartScene
  engine: VisionEngine
  settings: Settings
  calibration: Calibration | null
  onChange: (patch: Partial<Settings>) => void
  onRecalibrate: () => void
  onExit: () => void
  onFinished: (state: MatchState) => void
}

let nextId = 1

export function Play({ scene, engine, settings, calibration, onChange, onRecalibrate, onExit, onFinished }: Props) {
  const { mode, muted } = settings
  const config = useMemo<MatchConfig>(
    () => ({
      kind: settings.kind,
      doubleOut: settings.doubleOut && settings.kind !== 'high' && settings.kind !== 'clock',
      players: settings.players.map((name, i) => ({ name, color: PLAYER_COLORS[i] })),
    }),
    [settings.kind, settings.doubleOut, settings.players],
  )
  const [events, setEvents] = useState<MatchEvent[]>([])
  const [fixing, setFixing] = useState(false)
  const [popup, setPopup] = useState<{ id: number; text: string; at: Point; miss: boolean } | null>(null)
  const [trays, setTrays] = useState(() => scene.trays())
  const [stale, setStale] = useState(false)
  const sight = useRef<HTMLDivElement>(null)
  const bias = useRef<Point>({ x: 0, y: 0 })
  const state = useMemo(() => replay(config, events), [config, events])
  const player = state.players[state.current]
  const lastVisit = state.turnOver ? player.visits[player.visits.length - 1] : null

  useEffect(() => setMuted(muted), [muted])

  useEffect(() => {
    scene.setPaint(mode === 'wall' && clashesWithBoard(settings.color) ? 'blue' : 'classic')
    scene.setOpen(true)
    return () => {
      scene.syncDarts([], '', false, () => {})
      scene.setPaint('classic')
    }
  }, [scene, mode, settings.color])

  useEffect(() => {
    const measure = () => {
      setTrays(scene.trays())
      setStale(mode === 'wall' && calibration?.size !== windowSize())
    }
    scene.onLayout = measure
    measure()
    return () => void (scene.onLayout = null)
  }, [scene, mode, calibration])

  useEffect(() => {
    scene.setPlayers(
      state.players.map((p, i) => ({
        name: p.name,
        color: p.color,
        score: p.score,
        history: p.visits.map((v) => v.after),
        average: average(p).toFixed(1),
        target: targetText(config, p),
        active: !state.winners && i === state.current,
        dartsLeft: DARTS_PER_VISIT - state.darts.length,
        winner: state.winners?.includes(i) ?? false,
      })),
    )
  }, [scene, config, state])

  const landed = useCallback(
    (dart: Dart) => {
      if (dart.hit.ring === 'miss') sound.miss()
      else sound.thud()
      scene.flash(dart.hit)
      setPopup({ id: dart.id, text: hitLabel(dart.hit), at: scene.boardToScreen(dart.point), miss: dart.hit.ring === 'miss' })
    },
    [scene],
  )

  useEffect(() => {
    scene.syncDarts(state.darts, player.color, mode === 'front' || mode === 'wall', landed)
  }, [scene, state.darts, player.color, mode, landed])

  useEffect(() => {
    if (!lastVisit || state.winners) return
    if (lastVisit.bust) sound.bust()
    else if (lastVisit.total >= 100) sound.cheer()
  }, [lastVisit, state.winners])

  useEffect(() => {
    if (state.winners) sound.cheer()
  }, [state.winners])

  // Hand over to the next player once everyone has seen the result.
  useEffect(() => {
    if (!state.turnOver || state.winners || fixing) return
    const timer = setTimeout(() => setEvents((e) => [...e, { type: 'next' }]), 2600)
    return () => clearTimeout(timer)
  }, [state.turnOver, state.winners, fixing])

  const addDart = useCallback((point: Point) => {
    setEvents((e) => [...e, { type: 'dart', id: nextId++, point }])
  }, [])

  useThrows({
    sight,
    scene,
    engine,
    settings,
    calibration,
    bias,
    enabled: !state.turnOver && !fixing && !stale,
    onThrow: addDart,
  })

  // Correction: tap where the last dart really landed.
  useEffect(() => {
    if (!fixing) return
    const stage = document.getElementById('stage')!
    const place = (e: PointerEvent) => {
      const point = scene.screenToBoard(e.clientX, e.clientY)
      const last = events.findLast((x) => x.type === 'dart')
      if (!point || last?.type !== 'dart') return
      if (mode === 'front' || mode === 'wall') {
        // Learn half of the error, so repeated corrections settle instead of overshooting.
        const was = scene.boardToScreen(last.point)
        bias.current = {
          x: bias.current.x + (e.clientX - was.x) / 2,
          y: bias.current.y + (e.clientY - was.y) / 2,
        }
      }
      setEvents([...undo(events), { type: 'dart', id: nextId++, point }])
      setFixing(false)
    }
    stage.addEventListener('pointerup', place)
    return () => stage.removeEventListener('pointerup', place)
  }, [fixing, events, scene, mode])

  const thrown = events.some((e) => e.type === 'dart')
  const camera = mode !== 'mouse'
  const next = state.players[(state.current + 1) % state.players.length]

  const leave = () => {
    if (state.winners) onFinished(state)
    onExit()
  }

  const buttons = (
    <div className="tray-buttons">
      <button className="icon-button" disabled={!thrown || fixing} onClick={() => setEvents(undo(events))}>
        <Icon name="undo" />
        تراجع
      </button>
      <button className="icon-button" disabled={!thrown} aria-pressed={fixing} onClick={() => setFixing(!fixing)}>
        <Icon name="fix" />
        صحّح
      </button>
      {camera && (
        <button className="icon-button" disabled={state.turnOver || fixing} onClick={() => addDart({ x: 0, y: -240 })}>
          <Icon name="miss" />
          بره
        </button>
      )}
      <button className="icon-button" onClick={() => onChange({ muted: !muted })}>
        <Icon name={muted ? 'muted' : 'sound'} />
        {muted ? 'صامت' : 'صوت'}
      </button>
      <button className="icon-button" onClick={toggleFullscreen}>
        <Icon name="full" />
        تكبير
      </button>
      <button className="icon-button" onClick={leave}>
        <Icon name="exit" />
        خروج
      </button>
    </div>
  )

  return (
    <>
      <p className="visually-hidden" aria-live="polite">
        {state.players.map((p) => `${p.name}: ${p.score}`).join('، ')}
      </p>

      {trays ? (
        <>
          <div className="tray" style={trays.right}>
            {buttons}
          </div>
          {camera && (
            <div className="tray" style={trays.left}>
              <CameraView engine={engine} mirrored={mode !== 'wall'} outline={calibration?.outline} />
            </div>
          )}
        </>
      ) : (
        <>
          <ol className="strip">
            {state.players.map((p, i) => (
              <li key={p.name} aria-current={i === state.current} style={{ '--player': p.color } as React.CSSProperties}>
                <span>{p.name}</span>
                <strong>{p.score}</strong>
              </li>
            ))}
          </ol>
          <div className="dock">
            {camera && <CameraView engine={engine} mirrored={mode !== 'wall'} outline={calibration?.outline} />}
            {buttons}
          </div>
        </>
      )}

      <div ref={sight} className="sight" hidden>
        <svg viewBox="-30 -30 60 60" aria-hidden="true">
          {['edge', 'ink'].map((c) => (
            <path key={c} className={c} d="M0 -17a17 17 0 1 0 .01 0M0 -26v13M0 26V13M-26 0h13M26 0H13M0 0h.01" />
          ))}
        </svg>
      </div>

      {popup && (
        <output
          key={`popup-${popup.id}`}
          className={popup.miss ? 'popup miss' : 'popup'}
          style={{ left: popup.at.x, top: popup.at.y }}
          onAnimationEnd={() => setPopup(null)}
        >
          {popup.text}
        </output>
      )}

      {fixing ? (
        <p className="banner" role="status">
          <strong>دوس على المكان الصح</strong>
          <span>آخر رمية هتتنقل له</span>
        </p>
      ) : stale ? (
        <div className="banner" role="alert">
          <strong>مقاس الشاشة اتغير</strong>
          <button className="primary" onClick={onRecalibrate}>
            عيد ظبط الكاميرا
          </button>
        </div>
      ) : (
        lastVisit &&
        !state.winners && (
          <p className={lastVisit.total >= 100 ? 'banner big' : 'banner'} role="status" key={`visit-${events.length}`}>
            <strong>{lastVisit.bust ? 'حرقت!' : lastVisit.total === 180 ? 'مية وتمانين!' : lastVisit.total}</strong>
            <span>
              {state.players.length > 1 ? `الدور على ${next.name}` : 'لِمّ وارمي تاني'}
              {config.kind === 'high' && `، دور ${Math.min(HIGH_SCORE_ROUNDS, next.visits.length + 1)} من ${HIGH_SCORE_ROUNDS}`}
            </span>
          </p>
        )
      )}

      {state.winners && !fixing && (
        <section className="panel result" role="dialog" aria-label="نتيجة الماتش">
          <h2>
            {state.winners.length > 1
              ? 'تعادل!'
              : state.players.length === 1
                ? 'خلّصت!'
                : `${state.players[state.winners[0]].name} كسب!`}
          </h2>
          <table>
            <thead>
              <tr>
                <th>اللاعب</th>
                <th>السكور</th>
                <th>متوسط الدور</th>
                <th>أعلى دور</th>
                <th>رميات</th>
              </tr>
            </thead>
            <tbody>
              {state.players.map((p) => (
                <tr key={p.name}>
                  <th style={{ color: p.color }}>{p.name}</th>
                  <td>{p.score}</td>
                  <td>{average(p).toFixed(1)}</td>
                  <td>{Math.max(0, ...p.visits.map((v) => v.total))}</td>
                  <td>{p.dartsThrown}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <footer>
            <button className="quiet" onClick={() => setEvents(undo(events))}>
              رجّع آخر رمية
            </button>
            <button onClick={leave}>الشاشة الرئيسية</button>
            <button
              className="primary"
              onClick={() => {
                onFinished(state)
                setEvents([])
              }}
            >
              ماتش تاني
            </button>
          </footer>
        </section>
      )}
    </>
  )
}
