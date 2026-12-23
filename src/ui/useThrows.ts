import { useEffect, useRef, type RefObject } from 'react'
import { R, type Point } from '../game/board'
import type { DartScene } from '../scene/DartScene'
import type { Settings } from '../settings'
import type { Calibration } from '../vision/calibrate'
import type { VisionEngine } from '../vision/engine'
import { project } from '../vision/geometry'
import { FlickDetector, FrontFlightDetector, ImpactDetector, type Sample } from '../vision/throws'

/** Share of the frame width the hand moves through to sweep the whole board. */
const REACH = 0.42

const handToBoard = (p: Point): Point => ({
  // The camera faces the player, so image-left is the player's right.
  x: (-p.x / REACH) * R.board * 2,
  y: (-p.y / REACH) * R.board * 2,
})

/** Centimetres from the webcam → window pixels. Assumes a webcam centred just above the display. */
function webcamToWindow(p: Point, inches: number): Point {
  const ratio = screen.width / screen.height
  const widthCm = (inches * 2.54 * ratio) / Math.hypot(ratio, 1)
  const px = screen.width / widthCm
  const chrome = window.outerHeight - window.innerHeight
  return {
    x: screen.width / 2 - p.x * px - window.screenX,
    y: (-p.y - 0.8) * px - window.screenY - Math.max(0, chrome),
  }
}

/**
 * The sight is a DOM element rather than part of the 3D scene: moving it costs nothing, so the
 * scene stays idle while the player aims and the camera gets every frame.
 */
function moveSight(sight: HTMLElement | null, scene: DartScene | null, p: Point | null) {
  if (!sight) return
  sight.hidden = !p
  if (!p || !scene) return
  const { x, y } = scene.boardToScreen(p)
  sight.style.transform = `translate(${x}px, ${y}px)`
}

interface Options {
  sight: RefObject<HTMLElement | null>
  scene: DartScene | null
  engine: VisionEngine
  settings: Settings
  calibration: Calibration | null
  enabled: boolean
  /** Learned offset in window pixels, from the player's corrections */
  bias: { current: Point }
  onThrow: (point: Point) => void
}

/** Turns camera samples or pointer input into throws on the board. */
export function useThrows({ sight, scene, engine, settings, calibration, enabled, bias, onThrow }: Options) {
  const live = useRef({ enabled, onThrow })
  live.current = { enabled, onThrow }
  const { mode, color, objectCm, screenInches } = settings

  useEffect(() => {
    if (!enabled) moveSight(sight.current, scene, null)
  }, [enabled, scene, sight])

  useEffect(() => {
    if (!scene || mode === 'mouse') return
    engine.track(color, mode === 'wall')

    const land = (window: Point) => {
      const p = scene.screenToBoard(window.x + bias.current.x, window.y + bias.current.y)
      if (p) live.current.onThrow(p)
    }

    if (mode === 'flick') {
      const detector = new FlickDetector()
      let smooth: Point | null = null
      return engine.listen((s, t) => {
        // Keep feeding the detector while disabled so a jab from the last turn can't leak into the next.
        const hit = detector.update(s, t)
        if (!live.current.enabled) return
        if (hit) return live.current.onThrow(handToBoard(hit))
        smooth = s && follow(smooth, s)
        moveSight(sight.current, scene, smooth && handToBoard(smooth))
      })
    }

    if (mode === 'front') {
      const detector = new FrontFlightDetector(objectCm)
      return engine.listen((s, t) => {
        const hit = detector.update(s, t)
        if (hit && live.current.enabled) land(webcamToWindow(hit, screenInches))
      })
    }

    if (!calibration) return
    const toWindow = (p: Point) => {
      const f = project(calibration.toScreen, p)
      return { x: f.x * innerWidth, y: f.y * innerHeight }
    }
    const detector = new ImpactDetector((p) => {
      const f = project(calibration.toScreen, p)
      return f.x > -0.02 && f.x < 1.02 && f.y > -0.02 && f.y < 1.02
    })
    return engine.listen((s, t) => {
      const hit = detector.update(s, t)
      if (hit && live.current.enabled) land(toWindow(hit))
    })
  }, [scene, engine, mode, color, objectCm, screenInches, calibration, bias, sight])

  // Mouse and touch: the sight drifts like a real arm, so timing matters.
  useEffect(() => {
    if (!scene || mode !== 'mouse' || !enabled) return
    let pointer: Point | null = null
    let raf = 0
    const drifting = (t: number): Point | null => {
      const p = pointer && scene.screenToBoard(pointer.x, pointer.y)
      return (
        p && {
          x: p.x + 17 * Math.sin(t * 0.0021) + 7 * Math.sin(t * 0.0053 + 1),
          y: p.y + 15 * Math.sin(t * 0.0027 + 2) + 8 * Math.sin(t * 0.0046),
        }
      )
    }
    const tick = (t: number) => {
      moveSight(sight.current, scene, drifting(t))
      raf = requestAnimationFrame(tick)
    }
    const onBoard = (e: PointerEvent) => e.target instanceof HTMLCanvasElement && e.target.id === 'stage'
    const move = (e: PointerEvent) => (pointer = onBoard(e) ? { x: e.clientX, y: e.clientY } : null)
    const up = (e: PointerEvent) => {
      if (!onBoard(e) || e.button !== 0) return
      pointer = { x: e.clientX, y: e.clientY }
      const p = drifting(performance.now())
      if (p) live.current.onThrow(p)
    }
    raf = requestAnimationFrame(tick)
    addEventListener('pointermove', move)
    addEventListener('pointerdown', move)
    addEventListener('pointerup', up)
    return () => {
      cancelAnimationFrame(raf)
      removeEventListener('pointermove', move)
      removeEventListener('pointerdown', move)
      removeEventListener('pointerup', up)
      moveSight(sight.current, scene, null)
    }
  }, [scene, mode, enabled, sight])
}

/** Heavy smoothing when the hand is still, light when it moves. */
function follow(prev: Point | null, s: Sample): Point {
  if (!prev) return { x: s.x, y: s.y }
  const k = Math.min(1, 0.18 + Math.hypot(s.x - prev.x, s.y - prev.y) * 14)
  return { x: prev.x + (s.x - prev.x) * k, y: prev.y + (s.y - prev.y) * k }
}
