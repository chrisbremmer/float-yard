import { cast } from './ballistics.ts'
import { spawn, type Player } from './move.ts'
import { Rifle, type Shot } from './rifle.ts'
import {
  simulate,
  type DuelEvent,
  type Fighter,
  type Input,
  type Phase,
  type Pose,
  type Seat,
  type Snapshot,
} from './protocol.ts'

// 800 ms. Uplink, downlink, batching and smoothing add up: a 150 ms link needs
// about 76 ticks and a 250 ms one about 90. Fast links never come near it.
export const rewindTicks = 96
export const contestTicks = 36 // how long a late, earlier shot may still arrive
export const tradeTicks = 6 // this close together is a draw
export const maxAllowance = 120
export const winningScore = 5
const downTicks = 150
const firstCountdown = 360
const nextCountdown = 180
const historyTicks = 120
const maxHistory = 300
const maxEvents = 256
const seats = [0, 1] as const

type Record = { pose: Pose; tick: number }

// Left and right starting places on the sand, each pair hidden from the other
// by a pillar. Scripted duels came out within a few points of even on all three
// at every gravity. Three pairs against two sides: six points cover every case.
export const starts = [
  [[-6.65, -21.75], [9.51, -18.85]], // across the yard, each 2.25 m from its own ramp
  [[-3, -10], [5.9, -31.6]], // the long diagonal
  [[-9, -13], [9, -9.1]], // in front of the camp
] as const

function fighter([x, z]: readonly [number, number], [tx, tz]: readonly [number, number], gravity: number): Fighter {
  const p = Object.assign(spawn(), { x, y: 0, z, yaw: Math.atan2(x - tx, z - tz), pitch: 0, gravity })
  return { p, gun: new Rifle(), hp: 100, ack: 0, dead: false }
}

function valid(cmd: unknown): cmd is Input {
  if (!cmd || typeof cmd !== 'object') return false
  const i = cmd as Input
  return (
    Number.isSafeInteger(i.n) &&
    i.n > 0 &&
    Number.isInteger(i.keys) &&
    i.keys >= 0 &&
    i.keys < 128 &&
    Number.isFinite(i.yaw) &&
    Math.abs(i.yaw) <= 1e6 &&
    Number.isFinite(i.pitch) &&
    Math.abs(i.pitch) <= 1.531 &&
    Number.isFinite(i.view) &&
    Number.isFinite(i.at) &&
    typeof i.press === 'boolean' &&
    typeof i.trigger === 'boolean' &&
    typeof i.reload === 'boolean'
  )
}

const channel = () => ({
  queue: [] as Input[],
  allowance: maxAllowance,
  at: 0,
  distance: 0,
  history: [] as Record[],
})

function between(a: Pose, b: Pose, f: number): Pose {
  if (f <= 0) return a
  if (f >= 1) return b
  const mix = { ...(f < 0.5 ? a : b) }
  for (const k of ['t', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'eye', 'pitch', 'tuck'] as const)
    mix[k] = a[k] + (b[k] - a[k]) * f
  const turn = b.yaw - a.yaw
  mix.yaw = a.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * f
  return mix
}

export class Duel {
  private tick = 0
  private epoch = 0
  private phase: Phase = 'waiting'
  private until = 0
  private readonly gravity: number
  private score: [number, number]
  private connected: [boolean, boolean] = [false, false]
  private ready: [boolean, boolean] = [false, false]
  private players: [Fighter, Fighter]
  private channels = [channel(), channel()]
  private events: DuelEvent[] = []
  private lastId = 0
  private points = 0 // awarded so far, which decides the places and the sides
  // When each player died, on the clock their killer's shot was issued.
  private died: [number, number] = [Infinity, Infinity]
  private verdict = 0 // tick at which the contested window closes
  private decided = false

  constructor(gravity = 400, score: [number, number] = [0, 0]) {
    this.gravity = [400, 700, 800].includes(gravity) ? gravity : 400
    this.score = score.every((n) => Number.isInteger(n) && n >= 0) ? [score[0], score[1]] : [0, 0]
    this.points = this.score[0] + this.score[1]
    this.players = this.line()
  }

  static pose(p: Player, gun: Rifle, t: number): Pose {
    const { x, y, z, vx, vy, vz, yaw, pitch, eye, duck, ground, tuck } = p
    return { x, y, z, vx, vy, vz, yaw, pitch, eye, duck, ground, tuck, t, reload: gun.reloadFraction }
  }

  connect(seat: Seat) {
    this.connected[seat] = true
  }

  disconnect(seat: Seat) {
    this.connected[seat] = false
    this.ready = [false, false]
    this.phase = 'waiting'
    this.channels = [channel(), channel()]
  }

  setReady(seat: Seat) {
    if (!this.connected[seat] || (this.phase !== 'waiting' && this.phase !== 'over')) return
    this.ready[seat] = true
    if (!this.connected.every(Boolean) || !this.ready.every(Boolean)) return
    if (this.finished) this.score = [0, 0]
    this.begin(firstCountdown)
  }

  // A hidden or silent page. An unfinished point is replayed, never awarded.
  pause(on: boolean) {
    if (on) {
      if (this.phase !== 'countdown' && this.phase !== 'live' && this.phase !== 'down') return
      // A kill stands. Hiding or reloading must not take it back.
      if (this.phase === 'down' && !this.decided) this.decide()
      if (this.finished) this.end()
      else this.phase = 'paused'
    } else if (this.phase === 'paused') this.begin(firstCountdown)
  }

  private get finished() {
    return this.score.some((n) => n >= winningScore)
  }

  private end() {
    this.phase = 'over'
    this.ready = [false, false]
  }

  private line(): [Fighter, Fighter] {
    const pair = starts[this.points % starts.length],
      side = this.points % 2
    return [fighter(pair[side], pair[1 - side], this.gravity), fighter(pair[1 - side], pair[side], this.gravity)]
  }

  private begin(countdown: number) {
    this.epoch++
    this.phase = 'countdown'
    this.until = this.tick + countdown
    this.ready = [false, false]
    this.players = this.line()
    this.channels = [channel(), channel()]
    this.died = [Infinity, Infinity]
    this.decided = false
    for (const seat of seats) this.record(seat, seat ? 0 : this.tick)
  }

  // False means malformed. Stale, early or duplicate commands are ignored.
  receive(seat: Seat, epoch: number, inputs: Input[]): boolean {
    if ((seat !== 0 && seat !== 1) || !Number.isSafeInteger(epoch)) return false
    if (!Array.isArray(inputs) || inputs.length > maxAllowance) return false
    for (let i = 0; i < inputs.length; i++) if (!valid(inputs[i])) return false
    if (!this.connected[seat] || epoch !== this.epoch) return true
    const playing = this.phase === 'live' || this.phase === 'down'
    // A guest whose clock runs slightly ahead waits in the queue. The host
    // shares this clock, so only a command for the very next step can count.
    if (!playing && !(this.phase === 'countdown' && (seat === 1 || this.tick + 1 >= this.until))) return true
    const { queue } = this.channels[seat]
    for (const cmd of inputs) {
      const last = queue.at(-1)?.n ?? this.players[seat].ack
      // Remote commands must be contiguous: a gap would fork the prediction.
      // Refusing leaves it unacknowledged, so the guest sends it again.
      if (cmd.n <= last || (seat === 1 && cmd.n !== last + 1)) continue
      if (queue.length >= maxAllowance * 2) break
      queue.push(cmd)
    }
    return true
  }

  private emit(event: Omit<DuelEvent, 'id'>) {
    this.events.push({ id: ++this.lastId, ...event })
    if (this.events.length > maxEvents) this.events.shift()
  }

  private record(seat: Seat, t: number) {
    const { history } = this.channels[seat]
    const { p, gun } = this.players[seat]
    history.push({ pose: Duel.pose(p, gun, t), tick: this.tick })
    // Keep the last older pose too: a silent player is still standing there.
    while (history.length > maxHistory || (history.length > 1 && history[1].tick < this.tick - historyTicks))
      history.shift()
  }

  // Where this player was at `view` on their own timeline, never further back
  // than the pose that was current rewindTicks ago.
  private rewind(seat: Seat, view: number): Pose {
    const { history } = this.channels[seat]
    let i = history.length - 1
    while (i > 0 && history[i].tick > this.tick - rewindTicks && history[i].pose.t > view) i--
    const a = history[i].pose,
      b = history[i + 1]?.pose
    return b ? between(a, b, (view - a.t) / (b.t - a.t)) : a
  }

  private execute(seat: Seat, input: Input) {
    const f = this.players[seat],
      ch = this.channels[seat],
      { p, gun } = f
    f.ack = input.n
    const at = seat ? Math.min(this.tick, Math.max(this.tick - rewindTicks, ch.at, input.at)) : this.tick
    ch.at = at
    // Issued after they were already dead. Acknowledged, never simulated. The
    // trade margin applies here too: clocks only agree to a few ticks, so a
    // near-tie must be a draw whichever side of it the estimate falls.
    if (at > this.died[seat] + tradeTicks) return
    const t = seat ? input.n : this.tick
    const grounded = p.ground,
      vy = p.vy,
      reloading = gun.reloadAge >= 0
    const shot = simulate(p, gun, input)
    if (!reloading && gun.reloadAge >= 0) this.emit({ type: 'reload', seat, t })
    if (grounded && !p.ground && p.vy > 0) this.emit({ type: 'jump', seat, t })
    if (!grounded && p.ground && vy < -1) this.emit({ type: 'land', seat, t })
    const speed = Math.hypot(p.vx, p.vz)
    ch.distance = p.ground ? ch.distance + speed / 120 : 0
    if (ch.distance >= 1.88) {
      ch.distance -= 1.88
      if (speed > 3) this.emit({ type: 'step', seat, t })
    }
    if (seat) this.record(1, t)
    if (shot) this.fire(seat, input.view, at, t, shot)
  }

  private fire(seat: Seat, view: number, at: number, t: number, shot: Shot) {
    const enemy = seat ? 0 : 1
    const f = this.players[seat],
      victim = this.players[enemy]
    const { part, damage, point } = cast(f.p, f.gun, shot, victim.dead ? null : this.rewind(enemy, view))
    this.emit({ type: 'shot', seat, t, ...point })
    if (!part || this.decided) return
    victim.hp = Math.max(0, victim.hp - damage)
    this.emit({ type: 'hit', seat, t, damage, head: part === 'head', ...point })
    if (victim.hp) return
    victim.dead = true
    this.died[enemy] = at
    this.emit({ type: 'kill', seat, t, head: part === 'head', ...point })
    if (this.phase === 'live') {
      this.phase = 'down'
      this.verdict = this.tick + contestTicks
      this.until = this.tick + downTicks
    }
  }

  // Both may be down by now. The earlier shot takes the point: its victim was
  // already dead when they pulled the trigger, whichever packet landed first.
  private decide() {
    this.decided = true
    const [host, guest] = this.died
    const draw = Math.abs(host - guest) <= tradeTicks
    const seat: Seat = guest < host || draw ? 0 : 1
    this.emit({ type: 'point', seat, t: seat ? this.players[1].ack : this.tick, ...(draw && { draw }) })
    if (draw) return
    this.score[seat]++
    this.points++
  }

  step() {
    ++this.tick
    if (this.phase === 'countdown' && this.tick >= this.until) this.phase = 'live'
    if (this.phase !== 'live' && this.phase !== 'down') return
    // The host always moves first, so a guest can never be shown a host pose
    // that isn't in the history yet.
    for (const seat of seats) {
      const ch = this.channels[seat]
      ch.allowance = Math.min(maxAllowance, ch.allowance + 1)
      let budget = seat ? ch.allowance : 1
      const fresh = seat === 0 && ch.queue.length > 0
      if (seat === 0 && !fresh) this.record(0, this.tick)
      while (budget-- > 0 && ch.queue.length) {
        ch.allowance--
        this.execute(seat, ch.queue.shift()!)
      }
      if (fresh) this.record(0, this.tick)
    }
    if (this.phase !== 'down') return
    if (!this.decided && this.tick >= this.verdict) this.decide()
    if (this.tick < this.until) return
    if (this.finished) this.end()
    else this.begin(nextCountdown)
  }

  // Poses after `since` on this seat's timeline, oldest first.
  poses(seat: Seat, since: number): Pose[] {
    return this.channels[seat].history.filter((r) => r.pose.t > since).map((r) => ({ ...r.pose }))
  }

  drain(): DuelEvent[] {
    return this.events.splice(0)
  }

  snapshot(): Snapshot {
    return {
      tick: this.tick,
      epoch: this.epoch,
      phase: this.phase,
      until: this.until,
      gravity: this.gravity,
      score: [...this.score],
      ready: [...this.ready],
      players: this.players.map((f) => ({
        ...f,
        p: { ...f.p },
        gun: Object.assign(new Rifle(), f.gun),
      })) as [Fighter, Fighter],
    }
  }
}
