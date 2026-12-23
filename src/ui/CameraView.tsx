import { useEffect, useRef } from 'react'
import type { Point } from '../game/board'
import type { VisionEngine } from '../vision/engine'

interface Props {
  engine: VisionEngine
  /** Webcams facing the player read naturally as a mirror */
  mirrored: boolean
  /** Draws the ring the player holds the object in while its colour is learned */
  sampling?: { center: Point; radius: number } | null
  outline?: Point[] | null
}

/** Live camera picture with what the tracker sees drawn on top. */
export function CameraView({ engine, mirrored, sampling, outline }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    return engine.listen((sample, _t, frame) => {
      const w = 640
      const h = Math.round((w * frame.height) / frame.width)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      ctx.setTransform(mirrored ? -1 : 1, 0, 0, 1, mirrored ? w : 0, 0)
      ctx.drawImage(engine.video, 0, 0, w, h)
      ctx.translate(w / 2, h / 2)
      const ring = (x: number, y: number, r: number, color: string, width: number) => {
        ctx.beginPath()
        ctx.arc(x * w, y * w, r * w, 0, Math.PI * 2)
        ctx.strokeStyle = 'rgb(0 0 0 / .55)'
        ctx.lineWidth = width + 4
        ctx.stroke()
        ctx.strokeStyle = color
        ctx.lineWidth = width
        ctx.stroke()
      }
      if (outline) {
        ctx.beginPath()
        outline.forEach((p, i) => (i ? ctx.lineTo(p.x * w, p.y * w) : ctx.moveTo(p.x * w, p.y * w)))
        ctx.closePath()
        ctx.strokeStyle = '#f7dc8b'
        ctx.lineWidth = 3
        ctx.stroke()
      }
      if (sampling) ring(sampling.center.x, sampling.center.y, sampling.radius, '#f1ecdf', 3)
      else if (sample) ring(sample.x, sample.y, sample.r + 0.012, '#f7dc8b', 4)
    })
  }, [engine, mirrored, sampling, outline])

  return <canvas ref={ref} className="camera-view" width={640} height={360} role="img" aria-label="صورة الكاميرا" />
}
