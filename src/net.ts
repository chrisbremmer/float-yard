import { spawn, step, type Player } from './move.ts'
import { mask, simulate, type Input, type Seat, type Snapshot } from './protocol.ts'
import { Rifle, type Cue, type Shot } from './rifle.ts'

const historyTicks = 6 // 50 ms of interpolation at 120 Hz
const maxPending = 48
const maxBuffered = 24 * 1024

type Frame = { tick: number; p: Player; arrival: number }

export class Net {
  readonly player = spawn()
  readonly gun = new Rifle()
  // Add to the render camera only. Never feed visual corrections back into physics.
  readonly correction = { x: 0, y: 0, z: 0 }
  seat: Seat | null = null
  snapshot: Snapshot | null = null
  status = 'Connecting…'
  ping = 0
  onCue: (id: Cue) => void = () => {}
  onEvent: (event: Snapshot['events'][number]) => void = () => {}

  private readonly room: string
  connected = false
  private readonly gravity: number
  private readonly factory: () => WebSocket
  private socket: WebSocket | null = null
  private retry?: ReturnType<typeof setTimeout>
  private heartbeat?: ReturnType<typeof setInterval>
  private failures = 0
  private lastReceive = 0
  private requestedReady = false
  private fatal = false

  private sequence = 0
  private pending: Input[] = []
  private batch: Input[] = []
  private frames: Frame[] = []
  private viewTick = 0

  constructor(room: string, gravity: number, factory: () => WebSocket) {
    this.room = room
    this.gravity = gravity
    this.factory = factory
    this.connect()
  }

  private send(data: object) {
    const socket = this.socket
    if (!socket || socket.readyState !== 1 || socket.bufferedAmount > maxBuffered) return false
    socket.send(JSON.stringify(data))
    return true
  }

  private connect() {
    if (this.fatal) return
    let socket: WebSocket
    try {
      socket = this.socket = this.factory()
    } catch {
      this.fatal = true
      this.status = 'Room unavailable. Reopen this game.'
      return
    }
    this.lastReceive = performance.now()
    socket.onopen = () => {
      if (this.socket !== socket) return
      this.status = 'Waiting for host…'
      this.send({ type: 'join', room: this.room, gravity: this.gravity })
    }
    socket.onmessage = (event) => {
      if (this.socket !== socket || this.fatal) return
      let data
      try {
        data = JSON.parse(event.data)
      } catch {
        return
      }
      if (!data) return
      this.lastReceive = performance.now()
      switch (data.type) {
        case 'welcome':
          if (data.seat !== 0 && data.seat !== 1) return
          this.seat = data.seat
          this.failures = 0
          this.status = ''
          this.send({ type: 'ping', time: performance.now() })
          if (this.requestedReady) this.send({ type: 'ready' })
          break
        case 'pong':
          if (Number.isFinite(data.time)) this.ping = Math.max(0, Math.round(performance.now() - data.time))
          break
        case 'error':
          this.status = String(data.message || 'Room unavailable')
          this.fatal = true
          this.stop()
          break
        case 'state':
          if (this.seat !== null) {this.connected=!!data.connected;this.receive(data, this.seat)}
          break
      }
    }
    socket.onclose = (e) => {
      if (this.socket !== socket) return
      if (e.code === 4001 || e.code === 4003) {
        this.status = e.code === 4001 ? 'Seat opened in another tab' : 'Room unavailable'
        this.fatal = true
      }
      this.reconnect()
    }
    this.heartbeat = setInterval(() => {
      if (this.socket !== socket) return
      const now = performance.now()
      if (now - this.lastReceive > 12000 || socket.bufferedAmount > maxBuffered) {
        this.reconnect()
      } else if (this.seat !== null) this.send({ type: 'ping', time: now })
    }, 2000)
  }

  private stop() {
    clearTimeout(this.retry)
    clearInterval(this.heartbeat)
    const socket = this.socket
    this.socket = null
    socket?.close()
    this.connected=false
    this.snapshot = null
    this.seat = null
    this.frames = []
    this.batch = []
    this.pending = []
    this.correction.x = this.correction.y = this.correction.z = 0
  }

  private reconnect() {
    this.stop()
    if (this.fatal) return
    this.status = 'Reconnecting…'
    const delay = Math.min(5000, 350 * 2 ** Math.min(this.failures++, 4))
    this.retry = setTimeout(() => this.connect(), delay)
  }

  close() {
    this.fatal = true
    this.stop()
  }

  ready() {
    this.requestedReady = true
    if (this.seat !== null) this.send({ type: 'ready' })
  }

  private receive(state: Snapshot, seat: Seat) {
    const previous = this.snapshot
    const self = state.players[seat]
    const rival = state.players[1 - seat]
    const reset = previous?.epoch !== state.epoch
    this.snapshot = state
    if (state.phase === 'over' && previous?.phase !== 'over') this.requestedReady = false
    if (state.phase === 'live' || state.phase === 'countdown') this.requestedReady = true

    // Disconnecting either seat clears both ready flags server-side. Restore the
    // surviving player's intent once, even though their socket never closed.
    if (
      state.phase === 'waiting' &&
      this.requestedReady &&
      !state.ready[seat] &&
      previous &&
      (previous.phase !== 'waiting' || previous.ready[seat])
    )
      this.send({ type: 'ready' })

    if (reset || state.phase !== 'live') {
      this.sequence = self.ack
      this.pending = []
      this.batch = []
      this.frames = []
      this.viewTick = state.tick
      this.correction.x = this.correction.y = this.correction.z = 0
    }
    const newest = this.frames.at(-1)
    if (!newest || state.tick > newest.tick) {
      this.frames.push({ tick: state.tick, p: rival.p, arrival: performance.now() })
      if (this.frames.length > 20) this.frames.shift()
    }

    const { x, y, z, pitch, yaw } = this.player
    // Restore the exact post-command pose and all enumerable weapon state, including
    // cooldowns, queued trigger edges and recovery. Replay without emitting effects.
    Object.assign(this.player, self.p)
    Object.assign(this.gun, self.gun)
    this.sequence = Math.max(this.sequence, self.ack)
    while (this.pending.length && this.pending[0].n <= self.ack) this.pending.shift()
    for (const input of this.pending) simulate(this.player, this.gun, input)
    if (!reset) {
      this.player.pitch = pitch
      this.player.yaw = yaw
      if (previous.phase === 'live' && state.phase === 'live') {
        const c = this.correction
        c.x += x - this.player.x
        c.y += y - this.player.y
        c.z += z - this.player.z
        if (Math.hypot(c.x, c.y, c.z) > 0.55) c.x = c.y = c.z = 0
      }
    }
    for (const event of state.events) this.onEvent(event)
  }

  tick(keys: ReadonlySet<string>, trigger: boolean, press: boolean, reload: boolean): Shot | undefined {
    if (this.snapshot?.phase !== 'live' || this.seat === null) return
    const command: Input = {
      n: ++this.sequence,
      keys: mask(keys),
      yaw: this.player.yaw,
      pitch: this.player.pitch,
      trigger,
      press,
      reload,
      view: Math.round(this.viewTick),
    }
    this.pending.push(command)
    if (this.pending.length > maxPending) this.pending.shift()
    this.batch.push(command)
    if (this.batch.length >= 2 || press || reload) this.flush()
    if (!this.snapshot) return
    return simulate(this.player, this.gun, command, this.onCue)
  }

  private flush() {
    if (!this.snapshot || !this.batch.length) return
    if (!this.send({ type: 'input', epoch: this.snapshot.epoch, inputs: this.batch })) {
      this.reconnect()
      return
    }
    this.batch = []
  }

  update(dt: number) {
    const c = this.correction,
      decay = Math.exp(-dt * 24)
    c.x *= decay
    c.y *= decay
    c.z *= decay
    const latest = this.frames.at(-1)
    if (!latest) return
    // Follow the server clock gradually to avoid replaying jitter. Never
    // extrapolate through a wall or past a round transition.
    const predicted = this.viewTick + dt / step
    const target = latest.tick + (performance.now() - latest.arrival) / 1000 / step - historyTicks
    const error = target - predicted
    const adjustment = Math.abs(error) > 15 ? error : error * Math.min(1, dt * 5)
    this.viewTick = Math.min(latest.tick, Math.max(this.viewTick, predicted + adjustment))
  }

  remote(): Player | null {
    if (!this.frames.length) return null
    while (this.frames.length > 1 && this.frames[1].tick <= this.viewTick) this.frames.shift()
    const [a, b] = this.frames
    const p = { ...a.p }
    if (!b || this.viewTick <= a.tick) return p
    const f = (this.viewTick - a.tick) / (b.tick - a.tick)
    for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'eye', 'pitch', 'tuck'] as const)
      p[k] += (b.p[k] - p[k]) * f
    const delta = b.p.yaw - a.p.yaw
    p.yaw += Math.atan2(Math.sin(delta), Math.cos(delta)) * f
    if (f > 0.5) {
      p.duck = b.p.duck
      p.ground = b.p.ground
    }
    return p
  }
}
