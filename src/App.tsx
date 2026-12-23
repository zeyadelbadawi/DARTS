import { useCallback, useEffect, useRef, useState } from 'react'
import { unlockAudio } from './audio'
import { loadRecords, recordMatch, save } from './game/storage'
import { DartScene } from './scene/DartScene'
import { loadSettings, type Settings } from './settings'
import { CameraSetup } from './ui/CameraSetup'
import { enterFullscreen } from './ui/fullscreen'
import { Play } from './ui/Play'
import { Setup } from './ui/Setup'
import type { Calibration } from './vision/calibrate'
import { VisionEngine } from './vision/engine'

type Screen = 'home' | 'setup' | 'camera' | 'play'

const engine = new VisionEngine()

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [scene, setScene] = useState<DartScene | null>(null)
  const [unsupported, setUnsupported] = useState(false)
  const [screen, setScreen] = useState<Screen>('home')
  const [settings, setSettings] = useState(loadSettings)
  const [calibration, setCalibration] = useState<Calibration | null>(null)
  const [records, setRecords] = useState(loadRecords)

  useEffect(() => {
    let created: DartScene | null = null
    let cancelled = false
    // The sign and slates are painted onto textures, so the fonts must be ready first.
    void Promise.all([
      document.fonts.load('100px Rakkas', 'نيشان123'),
      document.fonts.load('400 40px "Readex Pro Variable"', 'متوسط123'),
      document.fonts.load('700 40px "Readex Pro Variable"', '123'),
    ])
      .catch(() => {})
      .then(() => {
        if (cancelled) return
        try {
          created = new DartScene(canvas.current!)
          setScene(created)
        } catch {
          setUnsupported(true)
        }
      })
    return () => {
      cancelled = true
      created?.dispose()
    }
  }, [])

  useEffect(() => save('settings', settings), [settings])
  const change = useCallback((patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch })), [])

  useEffect(() => {
    if (screen !== 'play') scene?.setOpen(false)
    if (screen === 'home' || screen === 'setup') engine.stop()
  }, [screen, scene])

  return (
    <main data-screen={screen}>
      <canvas id="stage" ref={canvas} aria-label="لوحة الدارتس" role="img" />

      {unsupported && (
        <p className="banner" role="alert">
          <strong>المتصفح مش بيدعم WebGL</strong>
          <span>شغّل تسريع الجرافيكس من إعدادات المتصفح أو جرّب متصفح تاني.</span>
        </p>
      )}

      {scene && screen === 'home' && (
        <div className="home">
          <h1 className="visually-hidden">نيشان</h1>
          <p>ارمي على الشاشة، والكاميرا تحسبلك.</p>
          <button
            className="primary large"
            onClick={() => {
              unlockAudio()
              setScreen('setup')
            }}
          >
            العب
          </button>
          {records.length > 0 && (
            <table className="records">
              <caption>أحسن اللاعيبة</caption>
              <thead>
                <tr>
                  <th>اللاعب</th>
                  <th>كسب</th>
                  <th>أعلى دور</th>
                </tr>
              </thead>
              <tbody>
                {records.slice(0, 3).map((r) => (
                  <tr key={r.name}>
                    <th>{r.name}</th>
                    <td>
                      {r.wins} من {r.games}
                    </td>
                    <td>{r.bestVisit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {scene && screen === 'setup' && (
        <Setup
          settings={settings}
          onChange={change}
          onBack={() => setScreen('home')}
          onNext={() => setScreen(settings.mode === 'mouse' ? 'play' : 'camera')}
        />
      )}

      {scene && screen === 'camera' && (
        <CameraSetup
          engine={engine}
          settings={settings}
          calibration={calibration}
          onChange={change}
          onCalibrated={setCalibration}
          onBack={() => setScreen('setup')}
          onStart={() => {
            if (settings.mode === 'front') void enterFullscreen()
            setScreen('play')
          }}
        />
      )}

      {scene && screen === 'play' && (
        <Play
          scene={scene}
          engine={engine}
          settings={settings}
          calibration={calibration}
          onChange={change}
          onRecalibrate={() => setScreen('camera')}
          onExit={() => setScreen('home')}
          onFinished={(state) => {
            recordMatch(state)
            setRecords(loadRecords())
          }}
        />
      )}
    </main>
  )
}
