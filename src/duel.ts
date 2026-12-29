import { blocks } from './layout.ts'
import { spawn, type Player } from './move.ts'
import { Rifle, type Shot } from './rifle.ts'
import { simulate, type DuelEvent, type Fighter, type Input, type Seat, type Snapshot } from './protocol.ts'

const seats = [0, 1] as const
const hz = 120
const rewind = 15 // 125 ms at most, always within this life
const cover = blocks.map((b) => ({ ...b, c: Math.cos(b.angle ?? 0), s: Math.sin(b.angle ?? 0) }))
type Vector = { x: number; y: number; z: number }

// Clip a ray against a convex hull. Coordinates in the horizontal plane are
// local to a rotated block. For inclines the sixth plane is the ramp's slope.
function prism(
  x: number,
  y: number,
  z: number,
  dx: number,
  dy: number,
  dz: number,
  w: number,
  h: number,
  d: number,
  ramp = false,
) {
  let near = 0,
    far = Infinity
  function inside(distance: number, rate: number) {
    if (Math.abs(rate) < 1e-9) return distance >= 0
    if (rate > 0) far = Math.min(far, distance / rate)
    else near = Math.max(near, distance / rate)
    return near <= far
  }
  if (
    !inside(w / 2 - x, dx) ||
    !inside(w / 2 + x, -dx) ||
    !inside(d / 2 - z, dz) ||
    !inside(d / 2 + z, -dz) ||
    !inside(y, -dy)
  )
    return Infinity
  const slope = ramp ? h / d : 0
  return inside(h - y - slope * (z + d / 2), dy + slope * dz) ? near : Infinity
}

export function wallDistance(o: Vector, v: Vector) {
  let closest = v.y < 0 ? -o.y / v.y : Infinity
  for (const b of cover) {
    const x = o.x - b.x,
      z = o.z - b.z
    const hit = prism(
      x * b.c - z * b.s,
      o.y - b.y,
      x * b.s + z * b.c,
      v.x * b.c - v.z * b.s,
      v.y,
      v.x * b.s + v.z * b.c,
      b.w,
      b.h,
      b.d,
      b.ramp,
    )
    closest = Math.min(closest, hit)
  }
  return closest
}

// Same YXZ rotation as the predicted camera. Recoil displaces aim before
// applying this shot's local cone. The weapon itself cannot block a hit.
function cast(p: Player, gun: Rifle, shot: Shot, target: Player) {
  const o = { x: p.x, y: p.y + p.eye, z: p.z }
  const yaw = p.yaw + gun.yaw,
    pitch = Math.min(1.56, p.pitch + gun.pitch)
  const y = shot.y * Math.cos(pitch) + Math.sin(pitch)
  const z = shot.y * Math.sin(pitch) - Math.cos(pitch)
  const len = Math.hypot(shot.x, y, z)
  const v = {
    x: (shot.x * Math.cos(yaw) + z * Math.sin(yaw)) / len,
    y: y / len,
    z: (z * Math.cos(yaw) - shot.x * Math.sin(yaw)) / len,
  }
  const wall = wallDistance(o, v)
  const x0 = o.x - target.x,
    y0 = o.y - target.y,
    z0 = o.z - target.z
  const c = Math.cos(target.yaw),
    s = Math.sin(target.yaw)
  const x = x0 * c - z0 * s,
    z1 = z0 * c + x0 * s,
    dx = v.x * c - v.z * s,
    dz = v.z * c + v.x * s
  const eye = target.eye
  const head = prism(x, y0 - eye + 0.145, z1 + 0.21, dx, v.y, dz, 0.29, 0.31, 0.31)
  const chest = prism(x, y0 - eye * 0.41, z1 + 0.075, dx, v.y, dz, 0.54, eye * 0.59 - 0.11, 0.42)
  const legs = prism(x, y0, z1, dx, v.y, dz, 0.43, eye * 0.41, 0.44)
  const distance = Math.min(legs, chest, head, wall)
  const damage = distance === wall ? 0 : distance === head ? 100 : distance === chest ? 27 : 23
  const point = Number.isFinite(distance)
    ? { x: o.x + v.x * distance, y: o.y + v.y * distance, z: o.z + v.z * distance }
    : {}
  return { damage, point }
}

function fighter(left: boolean, gravity: number): Fighter {
  const p = spawn()
  // Equal distance behind the central pillar. Side swaps after every point.
  Object.assign(p, {
    x: left ? -6.65 : 9.51,
    y: 0,
    z: -20.3,
    yaw: left ? -Math.PI / 2 : Math.PI / 2,
    pitch: 0,
    gravity,
  })
  return { p, gun: new Rifle(), hp: 100, ack: 0 }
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
    typeof i.press === 'boolean' &&
    typeof i.trigger === 'boolean' &&
    typeof i.reload === 'boolean'
  )
}

function channel() {
  return {
    queue: [] as Input[],
    last: undefined as Input | undefined,
    idle: 0,
    distance: 0,
    history: [] as Player[],
  }
}

export class Duel {
  private tick = 0
  private epoch = 0
  private connected = [false, false]
  private ready = [false, false]
  private phase: Snapshot['phase'] = 'waiting'
  private score = [0, 0]
  private players: Fighter[]
  private channels = [channel(), channel()]
  private events: DuelEvent[] = []
  private until = 0
  private gravity: number
  private reverse = false

  constructor(gravity = 400) {
    this.gravity = [400, 700, 800].includes(gravity) ? gravity : 400
    this.players = [fighter(true, this.gravity), fighter(false, this.gravity)]
  }
  connect(seat: Seat) {
    this.connected[seat] = true
  }
  disconnect(seat: Seat) {
    this.connected[seat] = false
    this.ready = [false, false]
    if (this.phase !== 'over') this.phase = 'waiting'
    this.events = []
    this.channels = [channel(), channel()]
  }

  private begin() {
    this.epoch++
    this.phase = 'countdown'
    this.until = this.tick + hz * 2
    this.ready = [false, false]
    this.players = [fighter(!this.reverse, this.gravity), fighter(this.reverse, this.gravity)]
    this.channels = [channel(), channel()]
  }

  receive(seat: Seat, message: unknown): boolean {
    if (!this.connected[seat] || !message || typeof message !== 'object') return false
    const m = message as Record<string, unknown>
    if (m.type === 'ready') {
      if (this.phase === 'waiting' || this.phase === 'over') {
        this.ready[seat] = true
        if (this.connected.every(Boolean) && this.ready.every(Boolean)) {
          if (this.phase === 'over') {
            this.score = [0, 0]
            this.reverse = !this.reverse
          }
          this.begin()
        }
      }
      return true
    }
    if (
      m.type !== 'input' ||
      !Number.isSafeInteger(m.epoch) ||
      !Array.isArray(m.inputs) ||
      m.inputs.length < 1 ||
      m.inputs.length > 16 ||
      !m.inputs.every(valid)
    )
      return false
    // In-flight commands for a previous life are harmless. Never carry them
    // through a round reset or drain a burst faster than real simulation time.
    if (this.phase !== 'live' || m.epoch !== this.epoch) return true
    const queue = this.channels[seat].queue,
      f = this.players[seat]
    for (const cmd of m.inputs) {
      if (cmd.n <= (queue.at(-1)?.n ?? f.ack)) continue
      queue.push(cmd)
      if (queue.length > 18) f.ack = queue.shift()!.n
    }
    return true
  }

  private move(seat: Seat) {
    const f = this.players[seat],
      ch = this.channels[seat]
    const command = ch.queue.shift()
    if (command) {
      f.ack = command.n
      ch.last = command
      ch.idle = 0
    } else ch.idle++
    const p = f.p
    const input = command ?? {
      n: f.ack,
      keys: ch.idle <= 12 ? (ch.last?.keys ?? 0) & ~16 : 0,
      yaw: p.yaw,
      pitch: p.pitch,
      press: false,
      trigger: false,
      reload: false,
      view: this.tick,
    }
    const prevGround = p.ground,
      prevVy = p.vy,
      wasReloading = f.gun.reloadAge >= 0
    const shot = simulate(p, f.gun, input)
    if (!wasReloading && f.gun.reloadAge >= 0) this.events.push({ type: 'reload', seat })
    if (prevGround && !p.ground && p.vy > 0) this.events.push({ type: 'jump', seat })
    if (!prevGround && p.ground && prevVy < -1) this.events.push({ type: 'land', seat })
    const speed = Math.hypot(p.vx, p.vz)
    ch.distance = p.ground ? ch.distance + speed / hz : 0
    if (ch.distance >= 1.88) {
      ch.distance -= 1.88
      if (speed > 3) this.events.push({ type: 'step', seat })
    }
    ch.history.push({ ...p })
    if (ch.history.length > rewind + 1) ch.history.shift()
    return shot
  }

  step() {
    ++this.tick
    if (this.phase === 'countdown' && this.tick >= this.until) this.phase = 'live'
    if (this.phase !== 'live') return
    // Both players move first. Resolve both valid shots before awarding
    // points, so simultaneous lethal shots replay the point.
    const shots = seats.map((seat) => this.move(seat))
    for (const seat of seats) {
      const shot = shots[seat]
      if (!shot) continue
      const enemy = 1 - seat,
        f = this.players[seat],
        victim = this.players[enemy]
      const history = this.channels[enemy].history
      const view = this.channels[seat].last?.view ?? this.tick
      const delay = Math.min(history.length - 1, Math.max(0, Math.round(this.tick - view)))
      const { damage, point } = cast(f.p, f.gun, shot, history[history.length - 1 - delay])
      this.events.push({ type: 'shot', seat, ...point })
      if (damage) {
        victim.hp = Math.max(0, victim.hp - damage)
        this.events.push({ type: 'hit', seat, damage, head: damage === 100, ...point })
      }
    }
    if (this.players.every((f) => f.hp > 0)) return
    for (const seat of seats) if (this.players[seat].hp > 0) ++this.score[seat]
    if (this.score.some((n) => n >= 5)) {
      this.phase = 'over'
      return
    }
    this.reverse = !this.reverse
    this.begin()
  }

  snapshot(): Snapshot {
    return {
      type: 'state',
      tick: this.tick,
      epoch: this.epoch,
      phase: this.phase,
      remaining: this.phase === 'countdown' ? (this.until - this.tick) / hz : 0,
      score: [...this.score],
      ready: [...this.ready],
      players: this.players.map((f) => ({ ...f, p: { ...f.p }, gun: Object.assign(new Rifle(), f.gun) })),
      events: this.events.splice(0),
    }
  }
}
