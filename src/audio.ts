// Original Foley and weapon effects. Render a few short variations in memory,
// then fire a single Web Audio source per event, even in a sustained burst.
export type SoundId =
  | 'shot'
  | 'dry'
  | 'pull'
  | 'insert'
  | 'rack'
  | 'shell'
  | 'step'
  | 'sand'
  | 'jump'
  | 'land'
  | 'impact'
  | 'hit'
  | 'head'
  | 'kill'
  | 'hurt'
  | 'hurthead'
  | 'beep'
  | 'go'
  | 'win'
  | 'lose'

const rate = 32000
const tau = Math.PI * 2
// Order seeds each clip's noise. Append new ids, never insert.
export const duration: Record<SoundId, number> = {
  shot: 0.56,
  dry: 0.12,
  pull: 0.37,
  insert: 0.27,
  rack: 0.34,
  shell: 0.37,
  step: 0.25,
  sand: 0.27,
  jump: 0.28,
  land: 0.36,
  impact: 0.29,
  hit: 0.19,
  head: 0.32,
  kill: 0.37,
  hurt: 0.3,
  hurthead: 0.62,
  beep: 0.16,
  go: 0.36,
  win: 0.95,
  lose: 1.05,
}

export function render(ctx: Pick<BaseAudioContext, 'createBuffer'>, id: SoundId, variant: number) {
  let seed = (Object.keys(duration).indexOf(id) + 1) * 971 + variant * 4793
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) | 0) >>> 0) / 4294967296
  const buffer = ctx.createBuffer(1, Math.ceil(duration[id] * rate), rate)
  const samples = buffer.getChannelData(0)
  const pitch = 0.955 + random() * 0.09

  // Filter a new noise impulse for each layer. Decay is the time constant
  // in seconds. A slower attack turns a sharp contact into a scrape.
  function grit(at: number, hz: number, level: number, decay: number, attack = 0.00035, q = 0.68) {
    const w = (tau * hz * pitch) / rate
    const alpha = Math.sin(w) / (2 * q)
    const a = (2 * Math.cos(w)) / (1 + alpha),
      b = (1 - alpha) / (1 + alpha),
      c = alpha / (1 + alpha)
    const fall = Math.exp(-1 / (rate * decay)),
      rise = Math.exp(-1 / (rate * attack))
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0,
      env = level * Math.sqrt((q * rate) / hz),
      start = 1
    const stop = Math.min(samples.length, Math.round((at + decay * 7) * rate))
    for (let i = Math.round(at * rate); i < stop; i++) {
      const x = random() * 2 - 1,
        y = c * (x - x2) + a * y1 - b * y2
      samples[i] += y * env * (1 - start)
      x2 = x1
      x1 = x
      y2 = y1
      y1 = y
      env *= fall
      start *= rise
    }
  }

  // Damped modes of a struck surface. A short pitch drop adds weight.
  function ring(at: number, hz: number, level: number, decay: number, drop = 0) {
    const fade = Math.exp(-1 / (rate * decay)),
      relax = Math.exp(-1 / (rate * 0.011))
    let phase = 0,
      speed = (tau * hz * pitch) / rate,
      extra = drop * speed
    const stop = Math.min(samples.length, Math.round((at + decay * 7) * rate))
    for (let i = Math.round(at * rate); i < stop; i++) {
      samples[i] += level * Math.sin(phase)
      phase += speed + extra
      extra *= relax
      level *= fade
    }
  }

  function metal(at: number, scale: number, level: number) {
    grit(at, 4200 * scale, level, 0.004)
    grit(at, 1100 * scale, level * 0.78, 0.009)
    ring(at, 640 * scale, level * 0.64, 0.008)
    ring(at, 1920 * scale, level * 0.3, 0.014)
    ring(at, 3710 * scale, level * 0.22, 0.012)
  }
  function slide(at: number, length: number, level: number) {
    grit(at, 1480, level, length * 0.42, 0.015)
    for (let i = 0; i < 13; i++)
      grit(at + (length * (i + random())) / 13, 2900, level * random() * 0.6, 0.005)
  }
  function thump(at: number, level: number) {
    grit(at, 182, level, 0.026, 0.002)
    ring(at, 82, level * 0.69, 0.036, 1.03)
    grit(at + 0.004, 490, level * 0.43, 0.014)
  }
  function scatter(at: number, length: number, level: number) {
    for (let i = 0; i < 23; i++)
      grit(at + length * random(), 1300 + random() * 4700, level * random(), 0.001 + random() * 0.004)
  }

  switch (id) {
    case 'shot':
      // A brief high pressure front, barrel report, outdoor reflections
      // and a quiet bolt closure before the next shot.
      grit(0, 6200, 1.04, 0.004, 0.0001)
      grit(0.001, 1980, 0.76, 0.019)
      grit(0.001, 580, 0.82, 0.036)
      ring(0, 102, 0.87, 0.034, 2.3)
      grit(0.003, 155, 0.74, 0.052)
      grit(0.006, 3600, 0.34, 0.037)
      for (const delay of [0.032, 0.058, 0.095, 0.154]) {
        const strength = 0.33 * Math.exp(-delay * 12)
        grit(delay + random() * 0.003, 880, strength, 0.055, 0.002)
        grit(delay, 240, strength * 1.28, 0.082, 0.003)
      }
      metal(0.079, 0.84, 0.17)
      break
    case 'dry':
      metal(0, 1.19, 0.24)
      metal(0.018, 0.82, 0.17)
      break
    case 'pull':
      metal(0, 1.08, 0.22)
      slide(0.013, 0.159, 0.155)
      metal(0.15, 0.71, 0.215)
      grit(0.163, 510, 0.133, 0.059, 0.016)
      break
    case 'insert':
      slide(0, 0.048, 0.24)
      thump(0.048, 0.37)
      metal(0.048, 0.76, 0.46)
      metal(0.072, 1.39, 0.29)
      ring(0.051, 395, 0.16, 0.031)
      break
    case 'rack':
      metal(0, 0.9, 0.29)
      slide(0.008, 0.069, 0.31)
      metal(0.077, 0.84, 0.35)
      slide(0.106, 0.04, 0.21)
      metal(0.148, 1.17, 0.52)
      grit(0.148, 320, 0.31, 0.028)
      break
    case 'shell':
      for (const at of [0, 0.105, 0.166, 0.198]) {
        const amount = 0.074 * Math.exp(-at * 9)
        const scale = 0.965 + 0.07 * random()
        grit(at, 6500, amount, 0.003)
        ring(at, 3940 * scale, amount, 0.027)
        ring(at, 6510 * scale, amount * 0.46, 0.018)
        ring(at, 2320 * scale, amount * 0.55, 0.033)
      }
      break
    case 'step':
    case 'sand':
    case 'land': {
      const soft = id === 'sand',
        weight = id === 'land' ? 1.85 : 1
      grit(0, 121, 0.21 * weight, 0.039, 0.005)
      ring(0.008, 78, 0.138 * weight, 0.036, 0.64)
      grit(0.002, soft ? 1140 : 2160, (soft ? 0.061 : 0.132) * weight, 0.015, 0.002)
      const toe = 0.047 + random() * 0.029
      grit(toe, 226, 0.085 * weight, 0.043, 0.004)
      grit(toe, 825, 0.06 * weight, 0.04, 0.011)
      scatter(0.019, soft ? 0.137 : 0.069, (soft ? 0.078 : 0.036) * weight)
      if (id === 'land') slide(0.095, 0.11, 0.15)
      break
    }
    case 'jump':
      grit(0, 215, 0.12, 0.048, 0.009)
      grit(0.004, 655, 0.145, 0.067, 0.039)
      grit(0.022, 3440, 0.084, 0.061, 0.035)
      scatter(0.004, 0.044, 0.041)
      break
    case 'impact':
      grit(0, 2650, 0.4, 0.011)
      grit(0.002, 630, 0.27, 0.027)
      scatter(0.021, 0.18, 0.105)
      break
    case 'hit':
    case 'head':
    case 'kill':
      // Confirm impacts just after the gun's initial transient.
      thump(0.023, 0.59)
      grit(0.023, 1770, 0.48, 0.019)
      grit(0.027, 5080, 0.37, 0.009)
      if (id === 'head') {
        metal(0.042, 1.19, 0.44)
        ring(0.042, 2460, 0.27, 0.06)
        ring(0.042, 3290, 0.17, 0.043)
      }
      if (id === 'kill') {
        thump(0.12, 0.5)
        metal(0.135, 0.82, 0.23)
        grit(0.124, 510, 0.18, 0.05, 0.004)
      }
      break
    case 'hurt':
      // A dull blow into webbing. Lower and closer than the crisp hit you deal.
      thump(0, 0.85)
      grit(0.002, 340, 0.62, 0.03, 0.001)
      grit(0.012, 760, 0.3, 0.024, 0.004)
      ring(0, 61, 0.42, 0.055, 0.8)
      break
    case 'hurthead':
      // The same blow, then a cracked-bell ring that nothing else uses.
      thump(0, 0.9)
      metal(0.004, 0.72, 0.62)
      grit(0.002, 2300, 0.5, 0.012)
      ring(0.006, 1310, 0.3, 0.11)
      ring(0.006, 1387, 0.24, 0.13)
      ring(0.006, 2790, 0.1, 0.06)
      break
    case 'beep':
      ring(0, 784, 0.3, 0.03)
      ring(0, 1568, 0.08, 0.02)
      break
    case 'go':
      ring(0, 1175, 0.32, 0.075)
      ring(0, 2350, 0.09, 0.04)
      metal(0, 1.1, 0.12)
      break
    case 'win':
      // Struck pipe, a rising fourth and octave. No synth fanfare.
      ;[587, 784, 1175].forEach((hz, i) => {
        ring(i * 0.13, hz, 0.24, i === 2 ? 0.13 : 0.075)
        ring(i * 0.13, hz * 2.76, 0.05, 0.03)
        grit(i * 0.13, 3100, 0.09, 0.004)
      })
      break
    case 'lose':
      ;[440, 349, 233].forEach((hz, i) => {
        ring(i * 0.17, hz, 0.26, i === 2 ? 0.14 : 0.08)
        ring(i * 0.17, hz * 2.76, 0.04, 0.03)
        grit(i * 0.17, 700, 0.1, 0.012)
      })
      break
  }
  // The sole and cloth absorb the brightest part of a scuff. Keep these
  // distinctly softer than a ricochet even through small laptop speakers.
  const cutoff = id === 'jump' ? 1190 : id === 'land' ? 1840 : id === 'step' ? 2220 : id === 'sand' ? 2810 : 0
  if (cutoff) {
    const k = 1 - Math.exp((-tau * cutoff) / rate)
    let low = 0
    for (let i = 0; i < samples.length; i++) {
      low += k * (samples[i] - low)
      samples[i] = low
    }
  }
  // Round the short noisy peaks and remove abrupt edges at the buffer end.
  for (let i = 0; i < samples.length; i++) {
    samples[i] = 0.89 * Math.tanh(samples[i] * 1.38) * Math.min(1, (samples.length - 1 - i) / 250)
  }
  return buffer
}

// Falloff per metre and the distance where a sound stops being useful.
// Shots carry across the whole yard. Footsteps never reach through it.
const reach: Partial<Record<SoundId, [fall: number, far: number]>> = {
  shot: [0.016, 90],
  impact: [0.09, 45],
  step: [0.15, 21],
  sand: [0.15, 21],
  jump: [0.13, 21],
  land: [0.1, 27],
  dry: [0.22, 14],
  pull: [0.16, 18],
  insert: [0.16, 18],
  rack: [0.16, 18],
}

// Yaw 0 looks down -Z, and turning left is positive.
export function spatial(
  id: SoundId,
  listener: { x: number; z: number; yaw: number },
  source: { x: number; z: number },
) {
  const dx = source.x - listener.x,
    dz = source.z - listener.z
  const distance = Math.hypot(dx, dz)
  const [fall, far] = reach[id] ?? [0.05, 60]
  const right = dx * Math.cos(listener.yaw) - dz * Math.sin(listener.yaw)
  const ahead = -dx * Math.sin(listener.yaw) - dz * Math.cos(listener.yaw)
  // Fade out over the last fifth instead of switching off.
  const edge = Math.max(0, Math.min(1, (far - distance) / (far * 0.2)))
  return {
    gain: edge / (1 + fall * distance),
    // Under two metres a sound sits in the middle of the head.
    pan: (0.88 * right) / Math.max(2, distance),
    // Air dulls distance, and your own head dulls whatever is behind it.
    cutoff: Math.max(1500, 15500 * Math.exp(-distance / 24)) * (ahead < -0.3 * distance ? 0.62 : 1),
  }
}

const maxVoices = 28
type Voice = { node: AudioBufferSourceNode; amp: GainNode }

export class YardAudio {
  private ctx?: AudioContext
  private master?: GainNode
  private volume = 0.7
  private bank = new Map<SoundId, AudioBuffer[]>()
  private sequence = new Map<SoundId, number>()
  private voices: Voice[] = []

  unlock() {
    if (typeof AudioContext === 'undefined') return
    if (!this.ctx) {
      const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' }))
      const limiter = ctx.createDynamicsCompressor()
      limiter.threshold.value = -8
      limiter.knee.value = 3
      limiter.ratio.value = 12
      limiter.attack.value = 0.001
      limiter.release.value = 0.085
      this.master = ctx.createGain()
      this.master.gain.value = this.volume
      // Bound coincident hits and landings even at the loudest volume.
      const ceiling = ctx.createWaveShaper()
      ceiling.curve = Float32Array.from({ length: 2049 }, (_, i) => {
        const v = (i - 1024) / 1024
        return Math.abs(v) <= 0.8 ? v : Math.sign(v) * (0.8 + 0.15 * Math.tanh((Math.abs(v) - 0.8) / 0.15))
      })
      this.master.connect(limiter).connect(ceiling).connect(ctx.destination)
      // On the first gesture, prepare one gunshot variant per idle task.
      // If a shot arrives sooner, play() fills the same cache on demand.
      const shots: AudioBuffer[] = []
      this.bank.set('shot', shots)
      let n = 0
      const warm = () => {
        shots[n] ??= render(ctx, 'shot', n)
        if (++n < 4) queue()
      }
      const queue = () =>
        typeof window.requestIdleCallback === 'function'
          ? window.requestIdleCallback(warm, { timeout: 160 })
          : window.setTimeout(warm, 16)
      queue()
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {})
  }

  setVolume(n: number) {
    this.volume = Math.max(0, Math.min(n, 1))
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.009)
  }

  play(id: SoundId, gain = 1, pan = 0) {
    this.emit(id, gain, pan)
  }

  // Someone else's sound, heard from where they stand.
  playAt(
    id: SoundId,
    listener: { x: number; z: number; yaw: number },
    source: { x: number; z: number },
    gain = 1,
  ) {
    const s = spatial(id, listener, source)
    this.emit(id, gain * s.gain, s.pan, s.cutoff)
  }

  private emit(id: SoundId, gain: number, pan: number, cutoff = 0) {
    const ctx = this.ctx
    if (!ctx || !this.master || !this.volume || gain <= 0.004) return
    const variant = this.sequence.get(id) ?? 0
    this.sequence.set(id, (variant + 1) % 4)
    let clips = this.bank.get(id)
    if (!clips) {
      clips = []
      this.bank.set(id, clips)
    }
    // A suspended context never ends its voices. Fade the oldest past the limit.
    while (this.voices.length >= maxVoices) {
      const old = this.voices.shift()!
      old.amp.gain.setTargetAtTime(0, ctx.currentTime, 0.004)
      old.node.stop(ctx.currentTime + 0.03)
    }
    const node = ctx.createBufferSource()
    node.buffer = clips[variant] ??= render(ctx, id, variant)
    const amp = ctx.createGain()
    amp.gain.value = gain
    const position = ctx.createStereoPanner()
    position.pan.value = Math.max(-1, Math.min(1, pan))
    let from: AudioNode = node
    if (cutoff) {
      const air = ctx.createBiquadFilter()
      air.type = 'lowpass'
      air.frequency.value = cutoff
      air.Q.value = 0.5
      from = node.connect(air)
    }
    from.connect(amp).connect(position).connect(this.master)
    const voice = { node, amp }
    this.voices.push(voice)
    node.onended = () => {
      const i = this.voices.indexOf(voice)
      if (i >= 0) this.voices.splice(i, 1)
      position.disconnect()
    }
    node.start()
  }
}
