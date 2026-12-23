import type { GameKind } from '../game/match'
import { PLAYER_COLORS, type Settings, type ThrowMode } from '../settings'
import { Icon } from './Icon'

const GAMES: { kind: GameKind; name: string; text: string }[] = [
  { kind: '301', name: '301', text: 'ابدأ من 301 وانزل لحد الصفر.' },
  { kind: '501', name: '501', text: 'نفس الفكرة، ماتش أطول.' },
  { kind: 'high', name: 'أعلى سكور', text: '7 أدوار، واللي يجمع أكتر يكسب.' },
  { kind: 'clock', name: 'حوالين الساعة', text: 'من 1 لـ 20 بالترتيب وبعدها البول.' },
]

const MODES: { mode: ThrowMode; name: string; text: string }[] = [
  { mode: 'flick', name: 'نشّن وانتر', text: 'كاميرا اللابتوب. الحاجة تفضل في إيدك، وتنتر إيدك ناحية الشاشة.' },
  { mode: 'front', name: 'رمية بكاميرا اللابتوب', text: 'ارمي كورة خفيفة على الشاشة. المكان بيتحسب من مسارها، فهو تقريبي.' },
  { mode: 'wall', name: 'رمية بكاميرا بتبص على الشاشة', text: 'موبايل أو كاميرا USB وراك. الأدق، والأحسن لبروجكتور أو تليفزيون.' },
  { mode: 'mouse', name: 'ماوس أو لمس', text: 'من غير كاميرا. استنى العلامة تيجي على الهدف وارمي.' },
]

interface Props {
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
  onBack: () => void
  onNext: () => void
}

export function Setup({ settings, onChange, onBack, onNext }: Props) {
  const { players, kind, doubleOut, mode } = settings
  const names = players.map((n) => n.trim())
  const problem = names.some((n) => !n)
    ? 'اكتب اسم لكل لاعب.'
    : new Set(names).size < names.length
      ? 'في اسمين زي بعض. غيّر واحد منهم.'
      : null
  const rename = (i: number, name: string) => onChange({ players: players.map((p, j) => (j === i ? name : p)) })

  return (
    <form
      className="panel setup"
      onSubmit={(e) => {
        e.preventDefault()
        if (problem) return
        onChange({ players: names })
        onNext()
      }}
    >
      <fieldset>
        <legend>مين بيلعب؟</legend>
        <ul className="players">
          {players.map((name, i) => (
            <li key={i} style={{ '--player': PLAYER_COLORS[i] } as React.CSSProperties}>
              <input value={name} maxLength={14} aria-label={`اسم اللاعب ${i + 1}`} onChange={(e) => rename(i, e.target.value)} />
              {players.length > 1 && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`شيل اللاعب ${i + 1}`}
                  onClick={() => onChange({ players: players.filter((_, j) => j !== i) })}
                >
                  <Icon name="miss" />
                </button>
              )}
            </li>
          ))}
          {players.length < 4 && (
            <li>
              <button type="button" className="add-player" onClick={() => onChange({ players: [...players, ''] })}>
                <Icon name="plus" />
                زوّد لاعب
              </button>
            </li>
          )}
        </ul>
      </fieldset>

      <fieldset>
        <legend>هتلعبوا إيه؟</legend>
        <div className="choices">
          {GAMES.map((g) => (
            <label key={g.kind} className="choice">
              <input type="radio" name="kind" checked={kind === g.kind} onChange={() => onChange({ kind: g.kind })} />
              <strong>{g.name}</strong>
              <span>{g.text}</span>
            </label>
          ))}
        </div>
        {(kind === '301' || kind === '501') && (
          <label className="check">
            <input type="checkbox" checked={doubleOut} onChange={(e) => onChange({ doubleOut: e.target.checked })} />
            لازم تقفل بدبل
          </label>
        )}
      </fieldset>

      <fieldset>
        <legend>هترموا إزاي؟</legend>
        <div className="choices">
          {MODES.map((m) => (
            <label key={m.mode} className="choice">
              <input type="radio" name="mode" checked={mode === m.mode} onChange={() => onChange({ mode: m.mode })} />
              <strong>{m.name}</strong>
              <span>{m.text}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <footer>
        {problem && <p role="alert">{problem}</p>}
        <button type="button" className="quiet" onClick={onBack}>
          رجوع
        </button>
        <button type="submit" className="primary">
          {mode === 'mouse' ? 'ابدأ الماتش' : 'اظبط الكاميرا'}
        </button>
      </footer>
    </form>
  )
}
