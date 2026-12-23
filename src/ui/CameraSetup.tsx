import { useCallback, useEffect, useRef, useState } from 'react'
import { clashesWithBoard, PRESET_COLORS, type Settings } from '../settings'
import { calibrate, CalibrationError, MARKERS, windowSize, type Calibration } from '../vision/calibrate'
import { cameraErrorText, listCameras, type VisionEngine } from '../vision/engine'
import { CameraView } from './CameraView'
import { enterFullscreen } from './fullscreen'

const SAMPLE_RING = { center: { x: 0, y: 0 }, radius: 0.06 }

interface Props {
  engine: VisionEngine
  settings: Settings
  calibration: Calibration | null
  onChange: (patch: Partial<Settings>) => void
  onCalibrated: (c: Calibration | null) => void
  onBack: () => void
  onStart: () => void
}

export function CameraSetup({ engine, settings, calibration, onChange, onCalibrated, onBack, onStart }: Props) {
  const { mode, color, objectCm, screenInches } = settings
  const wall = mode === 'wall'
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const [device, setDevice] = useState('')
  const [status, setStatus] = useState<'starting' | 'ready' | 'failed'>('starting')
  const [problem, setProblem] = useState<string | null>(null)
  const [sampling, setSampling] = useState(false)
  const [seen, setSeen] = useState(false)
  const [fps, setFps] = useState(0)
  const [marker, setMarker] = useState<number | null | undefined>(undefined)
  const calibrating = marker !== undefined
  const alive = useRef(true)

  const open = useCallback(
    async (deviceId?: string) => {
      setStatus('starting')
      setProblem(null)
      try {
        await engine.start(deviceId)
        if (!alive.current) return engine.stop()
        setCameras(await listCameras())
        setDevice(engine.deviceId ?? '')
        setStatus('ready')
      } catch (error) {
        if (!alive.current) return
        setStatus('failed')
        setProblem(cameraErrorText(error))
      }
    },
    [engine],
  )

  useEffect(() => {
    alive.current = true
    void open()
    return () => void (alive.current = false)
  }, [open])

  useEffect(() => engine.track(color), [engine, color])

  useEffect(() => {
    const timer = setInterval(() => {
      setSeen(engine.sample !== null)
      setFps(Math.round(engine.fps))
    }, 250)
    return () => clearInterval(timer)
  }, [engine])

  const takeColor = () => {
    const model = engine.sampleColor(SAMPLE_RING.center, SAMPLE_RING.radius * 0.8)
    if (!model) return setProblem('اللون ده باهت والكاميرا مش هتميزه. جرّب حاجة لونها أقوى أو زوّد النور.')
    setProblem(null)
    setSampling(false)
    onChange({ color: model })
  }

  const runCalibration = async () => {
    setProblem(null)
    setMarker(null)
    await enterFullscreen()
    try {
      onCalibrated(await calibrate(engine, setMarker))
    } catch (error) {
      onCalibrated(null)
      setProblem(error instanceof CalibrationError ? error.message : 'الظبط ماكملش. جرّب تاني.')
    }
    setMarker(undefined)
  }

  const needsCalibration = wall && calibration?.size !== windowSize()

  return (
    <>
      <section className="panel camera-setup" inert={calibrating}>
        <div className="viewfinder">
          <CameraView
            engine={engine}
            mirrored={!wall}
            sampling={sampling ? SAMPLE_RING : null}
            outline={wall && !needsCalibration ? calibration?.outline : null}
          />
          <p role="status">
            {status === 'starting'
              ? 'بنفتح الكاميرا…'
              : status === 'failed'
                ? 'الكاميرا مقفولة'
                : sampling
                  ? 'حط الحاجة جوه الدايرة'
                  : seen
                    ? 'شايفها'
                    : 'مش شايفها، ارفعها قدام الكاميرا'}
          </p>
        </div>

        <div className="controls">
          {status === 'failed' ? (
            <button className="primary" onClick={() => void open()}>
              افتح الكاميرا تاني
            </button>
          ) : (
            <>
              {cameras.length > 1 && (
                <label className="field">
                  الكاميرا
                  <select
                    value={device}
                    onChange={(e) => {
                      onCalibrated(null)
                      void open(e.target.value)
                    }}
                  >
                    {cameras.map((c, i) => (
                      <option key={c.deviceId} value={c.deviceId}>
                        {c.label || `كاميرا ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <fieldset>
                <legend>لون الحاجة اللي هترميها</legend>
                <div className="swatches">
                  {PRESET_COLORS.map((p) => (
                    <label key={p.name} title={p.name}>
                      <input
                        type="radio"
                        name="color"
                        aria-label={p.name}
                        checked={p.model.css === color.css}
                        onChange={() => onChange({ color: p.model })}
                      />
                      <i style={{ background: p.model.css }} />
                    </label>
                  ))}
                  {!PRESET_COLORS.some((p) => p.model.css === color.css) && (
                    <label title="لونك">
                      <input type="radio" name="color" aria-label="لونك" checked readOnly />
                      <i style={{ background: color.css }} />
                    </label>
                  )}
                </div>
                {sampling ? (
                  <div className="row">
                    <button className="primary" onClick={takeColor}>
                      خد اللون
                    </button>
                    <button className="quiet" onClick={() => setSampling(false)}>
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button onClick={() => setSampling(true)}>خد اللون من الكاميرا</button>
                )}
              </fieldset>

              {mode === 'front' && (
                <div className="row">
                  <label className="field">
                    قطر الكورة (سم)
                    <input
                      type="number"
                      min={2}
                      max={25}
                      step={0.1}
                      value={objectCm}
                      onChange={(e) => e.target.valueAsNumber > 0 && onChange({ objectCm: e.target.valueAsNumber })}
                    />
                  </label>
                  <label className="field">
                    مقاس الشاشة (بوصة)
                    <input
                      type="number"
                      min={10}
                      max={120}
                      step={0.1}
                      value={screenInches}
                      onChange={(e) => e.target.valueAsNumber > 0 && onChange({ screenInches: e.target.valueAsNumber })}
                    />
                  </label>
                </div>
              )}

              {wall && (
                <div className="field">
                  <p>
                    {needsCalibration
                      ? 'ثبّت الكاميرا بحيث تشوف الشاشة كلها، وبعدين دوس اظبط. هتظهر 5 نقط ورا بعض.'
                      : 'الكاميرا مظبوطة على الشاشة. ماتحركهاش.'}
                  </p>
                  <button disabled={status !== 'ready'} onClick={() => void runCalibration()}>
                    {needsCalibration ? 'اظبط الكاميرا على الشاشة' : 'عيد الظبط'}
                  </button>
                  {clashesWithBoard(color) && <p>اللون ده قريب من ألوان اللوحة، فهنلوّن اللوحة أزرق وأصفر.</p>}
                </div>
              )}
              {(wall || mode === 'front') && <p className="warning">ارمي حاجة طرية وخفيفة بس، عشان الشاشة ماتتكسرش.</p>}
              {status === 'ready' && fps > 0 && fps < 24 && mode !== 'flick' && (
                <p className="warning">الكاميرا بطيئة ({fps} صورة في الثانية) وممكن تفوّت رميات. زوّد النور في الأوضة.</p>
              )}
            </>
          )}
          {problem && <p role="alert">{problem}</p>}
          <footer>
            <button className="quiet" onClick={onBack}>
              رجوع
            </button>
            <button className="primary" disabled={status !== 'ready' || needsCalibration || sampling} onClick={onStart}>
              ابدأ الماتش
            </button>
          </footer>
        </div>
      </section>

      {calibrating && (
        <div className="calibration" role="status" aria-label="بنظبط الكاميرا على الشاشة">
          {marker !== null && (
            <i data-marker={marker} style={{ left: `${MARKERS[marker].x * 100}%`, top: `${MARKERS[marker].y * 100}%` }} />
          )}
        </div>
      )}
    </>
  )
}
