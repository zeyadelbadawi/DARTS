import type { Point } from '../game/board'
import type { Sample } from './throws'
import { BlobTracker, sampleColor, type ColorModel } from './tracker'

const PROCESS_WIDTH = 480

export interface Frame {
  data: Uint8ClampedArray
  width: number
  height: number
}

export type FrameListener = (sample: Sample | null, t: number, frame: Frame) => void

/** Owns the camera stream and turns every video frame into a tracked sample. */
export class VisionEngine {
  readonly video = document.createElement('video')
  frame: Frame | null = null
  sample: Sample | null = null
  fps = 0

  private stream: MediaStream | null = null
  private canvas = document.createElement('canvas')
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true })!
  private tracker: BlobTracker | null = null
  private listeners = new Set<FrameListener>()
  private run = 0
  private lastT = 0

  constructor() {
    this.video.muted = true
    this.video.playsInline = true
  }

  get active() {
    return this.stream !== null
  }

  get deviceId() {
    return this.stream?.getVideoTracks()[0]?.getSettings().deviceId
  }

  async start(deviceId?: string) {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('insecure context', 'SecurityError')
    this.stop()
    const run = this.run
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        width: { ideal: 1280 },
        height: { ideal: 720 },
        // A throw lasts about a third of a second, so frame rate matters more than resolution.
        frameRate: { ideal: 60 },
      },
    })
    if (run !== this.run) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    this.stream = stream
    this.video.srcObject = stream
    await this.video.play()
    if (run === this.run) this.loop(run)
  }

  stop() {
    this.run++
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.video.srcObject = null
    this.frame = null
    this.sample = null
    this.fps = 0
    this.lastT = 0
  }

  track(color: ColorModel | null, ignoreStatic = false) {
    this.tracker = color && new BlobTracker(color, ignoreStatic)
  }

  listen(fn: FrameListener) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** Samples a disc of the current frame. Centre and radius are fractions of the frame width. */
  sampleColor(center: Point, radius: number): ColorModel | null {
    const f = this.frame
    if (!f) return null
    return sampleColor(
      f.data,
      f.width,
      f.height,
      f.width * (0.5 + center.x),
      f.height / 2 + f.width * center.y,
      radius * f.width,
    )
  }

  private loop(run: number) {
    if ('requestVideoFrameCallback' in this.video) {
      const step = (now: number, meta: VideoFrameCallbackMetadata) => {
        if (run !== this.run) return
        this.process((meta.captureTime ?? now) / 1000)
        this.video.requestVideoFrameCallback(step)
      }
      this.video.requestVideoFrameCallback(step)
    } else {
      const video = this.video as HTMLVideoElement
      let seen = -1
      const step = (now: number) => {
        if (run !== this.run) return
        if (video.currentTime !== seen) {
          seen = video.currentTime
          this.process(now / 1000)
        }
        requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    }
  }

  private process(t: number) {
    const { videoWidth, videoHeight } = this.video
    if (!videoWidth || t <= this.lastT) return
    const width = Math.min(PROCESS_WIDTH, videoWidth)
    const height = Math.round((width * videoHeight) / videoWidth)
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
    }
    this.ctx.drawImage(this.video, 0, 0, width, height)
    const { data } = this.ctx.getImageData(0, 0, width, height)
    this.frame = { data, width, height }
    const dt = t - this.lastT
    if (this.lastT && dt < 1) this.fps = this.fps ? this.fps * 0.92 + 0.08 / dt : 1 / dt
    this.lastT = t

    const blob = this.tracker?.update(data, width, height) ?? null
    this.sample = blob && {
      t,
      x: (blob.x + 0.5) / width - 0.5,
      y: (blob.y + 0.5 - height / 2) / width,
      r: blob.r / width,
      edge: blob.edge,
    }
    for (const fn of this.listeners) fn(this.sample, t, this.frame)
  }
}

export async function listCameras() {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.filter((d) => d.kind === 'videoinput')
}

export function cameraErrorText(error: unknown): string {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
      return 'المتصفح مانع الكاميرا. اسمح بيها من علامة القفل جنب عنوان الصفحة وجرّب تاني.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'مفيش كاميرا متوصلة. وصّل كاميرا وجرّب تاني.'
    case 'NotReadableError':
      return 'الكاميرا شغالة في برنامج تاني. اقفله وجرّب تاني.'
    case 'SecurityError':
      return 'الكاميرا بتشتغل على localhost أو HTTPS بس. افتح اللعبة من عنوان آمن.'
    default:
      return 'الكاميرا ماشتغلتش. جرّب كاميرا تانية أو اعمل تحديث للصفحة.'
  }
}
