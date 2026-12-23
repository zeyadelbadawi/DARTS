/** All sounds are synthesised, so there is nothing to download. */
let ctx: AudioContext | null = null
let muted = false

export function setMuted(value: boolean) {
  muted = value
}

/** Browsers only allow audio after a user gesture; call this from a click handler. */
export function unlockAudio() {
  ctx ??= new AudioContext()
  if (ctx.state === 'suspended') void ctx.resume()
}

function noise(duration: number, frequency: number, q: number, gain: number, delay = 0) {
  if (!ctx) return
  const length = Math.ceil(ctx.sampleRate * duration)
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.value = frequency
  filter.Q.value = q
  const amp = ctx.createGain()
  amp.gain.value = gain
  source.connect(filter).connect(amp).connect(ctx.destination)
  source.start(ctx.currentTime + delay)
}

function tone(from: number, to: number, duration: number, gain: number, type: OscillatorType, delay = 0) {
  if (!ctx) return
  const t = ctx.currentTime + delay
  const osc = ctx.createOscillator()
  osc.type = type
  osc.frequency.setValueAtTime(from, t)
  osc.frequency.exponentialRampToValueAtTime(to, t + duration)
  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0, t)
  amp.gain.linearRampToValueAtTime(gain, t + 0.004)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  osc.connect(amp).connect(ctx.destination)
  osc.start(t)
  osc.stop(t + duration)
}

export const sound = {
  thud() {
    if (muted) return
    tone(170, 62, 0.13, 0.7, 'sine')
    noise(0.06, 1700, 0.8, 0.5)
  },
  miss() {
    if (muted) return
    tone(300, 180, 0.07, 0.3, 'triangle')
    noise(0.05, 900, 2, 0.6)
  },
  bust() {
    if (muted) return
    tone(210, 130, 0.35, 0.18, 'triangle')
    tone(160, 90, 0.5, 0.18, 'triangle', 0.2)
  },
  cheer() {
    if (muted) return
    ;[523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.5, 0.14, 'triangle', i * 0.09))
  },
}
