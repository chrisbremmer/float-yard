import type { Pose } from './protocol.ts'

// Plays a remote timeline back slightly in the past. Updates arrive about 22
// times a second in uneven bursts, each holding several poses. The delay grows
// or shrinks to whatever this connection needs, too slowly to notice.
const perMs = 120 / 1000
const minDelay = 50 * perMs,
  maxDelay = 200 * perMs
const memory = 4000 // ms of delivery history that decides the delay
const keep = 240

type Arrival = { now: number; lead: number; age: number }

export class Playback {
  private poses: Pose[] = []
  private arrivals: Arrival[] = []
  private base = -Infinity // best (least late) newest pose minus our clock, in ticks
  private slow = 0
  private last = 0
  private position = 0
  private wait = 100 * perMs
  private started = false

  // The timeline position on screen. Put this in Input.view.
  get view() {
    return this.position
  }
  // Milliseconds between the newest possible pose and the drawn one.
  get delay() {
    return this.wait / perMs
  }
  get newest() {
    return this.poses.at(-1)?.t ?? -1
  }

  // A new life. Forget the poses and the clock, keep what we know of the link.
  reset() {
    this.poses = []
    this.base = -Infinity
    this.arrivals = this.arrivals.map((a) => ({ ...a, lead: -Infinity }))
    this.slow = 0
    this.started = false
    this.position = 0
  }

  push(poses: readonly Pose[], now: number) {
    const before = this.newest
    for (const p of poses) {
      if (p.t > this.newest) this.poses.push(p)
      else this.fill(p)
    }
    if (this.newest === before) return
    // The first pose of a life is a player standing at a spawn. Their clock may
    // not be running yet, so it says nothing about delivery.
    if (before < 0) return
    if (this.poses.length > keep) this.poses.splice(0, this.poses.length - keep)
    const lead = this.newest - now * perMs
    // The remote clock stood still for a while (a pause, a full command window).
    // Follow it, or playback would sit on the newest pose until memory expires.
    this.slow = lead < this.base - 30 ? this.slow + 1 : 0
    if (this.slow >= 4) {
      this.arrivals = this.arrivals.map((a) => ({ ...a, lead: -Infinity }))
      this.slow = 0
    }
    this.arrivals = this.arrivals.filter((a) => now - a.now < memory)
    this.arrivals.push({ now, lead, age: -1 })
    this.base = Math.max(...this.arrivals.map((a) => a.lead))
    // How far behind the ideal clock we had fallen just before this arrived.
    // Playback must wait at least that long to have had something to draw.
    if (this.arrivals.length > 1) {
      this.arrivals.at(-1)!.age = now * perMs + this.base - before
    }
  }

  // A packet that overtook another can leave a gap that the later one fills.
  private fill(p: Pose) {
    if (p.t < this.position || p.t <= (this.poses[0]?.t ?? Infinity)) return
    const i = this.poses.findIndex((q) => q.t >= p.t)
    if (i > 0 && this.poses[i].t !== p.t) this.poses.splice(i, 0, p)
  }

  advance(now: number) {
    const dt = Math.max(0, now - this.last)
    this.last = now
    if (!this.poses.length) return
    const ages = this.arrivals.filter((a) => a.age >= 0).map((a) => a.age)
    if (ages.length >= 8) {
      ages.sort((a, b) => a - b)
      const want = Math.min(maxDelay, Math.max(minDelay, ages[Math.floor(ages.length * 0.9)] + 1))
      const ease = want > this.wait ? 0.012 : 0.004 // ticks per ms
      this.wait += Math.max(-ease * dt, Math.min(ease * dt, want - this.wait))
    }
    const target = now * perMs + this.base - this.wait
    if (!this.started) {
      this.started = true
      this.position = Math.max(this.poses[0].t, target)
    } else {
      const natural = this.position + dt * perMs
      const error = target - natural
      // Within 12% of real speed, a correction reads as ordinary movement. After
      // a hitch, hurry instead of teleporting. After a real outage, jump: being
      // slow to catch up there costs more shots than the jump does.
      const cap = Math.max(0.12, 0.12 + (Math.abs(error) - 24) / 48)
      const nudge = Math.max(-cap, Math.min(cap, error / 24)) * dt * perMs
      const next = Math.abs(error) > 64 ? target : natural + nudge
      this.position = Math.max(this.position, next)
    }
    this.position = Math.max(this.poses[0].t, Math.min(this.newest, this.position))
    while (this.poses.length > 2 && this.poses[1].t <= this.position) this.poses.shift()
  }

  // The pose at `view`. Holds at the newest pose rather than guess past it.
  sample(): Pose | null {
    const a = this.poses[0]
    if (!a) return null
    const i = this.poses.findIndex((p) => p.t > this.position)
    if (i < 0) return { ...this.poses.at(-1)! }
    if (i === 0) return { ...a }
    return blend(this.poses[i - 1], this.poses[i], this.position)
  }
}

export function blend(a: Pose, b: Pose, t: number): Pose {
  const f = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)))
  const p = { ...a, t }
  for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'eye', 'pitch', 'tuck'] as const) p[k] += (b[k] - a[k]) * f
  const delta = b.yaw - a.yaw
  p.yaw += Math.atan2(Math.sin(delta), Math.cos(delta)) * f
  if (a.reload >= 0 && b.reload > a.reload) p.reload += (b.reload - a.reload) * f
  if (f >= 0.5) {
    p.duck = b.duck
    p.ground = b.ground
    if (a.reload < 0 || b.reload < 0) p.reload = b.reload
  }
  return p
}
