// One tick is 1/120 second. Only the shot itself samples dispersion.
// View punch and the shooter's own mouse compensation are independent.
export const capacity = 24,
  cycle = 14,
  reloadTicks = 276
export type Stance = { ground: boolean; duck: boolean; vx: number; vz: number }
export type Shot = { x: number; y: number }
export type Cue = 'dry' | 'pull' | 'insert' | 'rack'
const radians = Math.PI / 180

export class Rifle {
  ammo = capacity
  fired = 0
  cooldown = 0
  age = 1000
  reloadAge = -1
  heat = 0
  pitch = 0
  yaw = 0
  private up = 0
  private side = 0
  private dry = false
  private queued = 0

  reload() {
    if (this.ammo === capacity || this.reloadAge >= 0) return
    this.reloadAge = 0
    this.queued = 0
  }
  get reloadFraction() {
    return this.reloadAge < 0 ? -1 : this.reloadAge / reloadTicks
  }
  get kick() {
    return Math.max(0, 1 - this.age / 17) ** 2
  }
  press() {
    if (this.reloadAge < 0) this.queued = cycle
  }
  release() {
    this.queued = 0
    this.dry = false
  }

  spread(p: Stance) {
    const speed = Math.hypot(p.vx, p.vz)
    const base = !p.ground ? 4.8 : speed > 3 ? 2.65 : 0.115
    return radians * (base + Math.min(2.45, this.heat ** 1.42 * 0.071) * (p.duck ? 0.73 : 1))
  }

  tick(p: Stance, held: boolean, sound: (cue: Cue) => void, random = Math.random): Shot | undefined {
    ++this.age
    if (this.cooldown > 0) --this.cooldown
    if (!held) this.dry = false
    // Kick is delivered quickly, then settles over a longer interval.
    this.pitch = this.pitch * 0.968 + this.up * 0.41
    this.yaw = this.yaw * 0.975 + this.side * 0.41
    this.up *= 0.59
    this.side *= 0.59
    if (this.age > 21) this.heat = Math.max(0, this.heat - 0.19)
    if (this.reloadAge >= 0) {
      ++this.reloadAge
      if (this.reloadAge === 53) sound('pull')
      // Start the clips before contact so their transients match the rig.
      if (this.reloadAge === 160) sound('insert')
      if (this.reloadAge === 166) this.ammo = capacity
      if (this.reloadAge === 210) sound('rack')
      if (this.reloadAge === reloadTicks) this.reloadAge = -1
      return
    }
    if (!held && !this.queued) return
    if (this.queued > 0) --this.queued
    if (this.cooldown) return
    this.queued = 0
    if (!this.ammo) {
      if (!this.dry) {
        sound('dry')
        this.dry = true
      }
      return
    }
    this.ammo--
    this.fired++
    const angle = random() * Math.PI * 2
    const radius = Math.sqrt(random()) * this.spread(p)
    const shot = { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }
    this.age = 0
    this.cooldown = cycle
    const leverage = !p.ground ? 1.48 : Math.hypot(p.vx, p.vz) > 0.2 ? 1.13 : p.duck ? 0.76 : 1
    this.up = leverage * radians * (0.58 + Math.min(this.heat * 0.235, 1.82))
    this.side =
      leverage *
      radians *
      (Math.sin(this.heat * 0.86 + 0.3) * Math.min(1.64, this.heat * 0.22) + (random() - 0.5) * 0.18)
    this.heat = Math.min(12, this.heat + 1)
    return shot
  }
}
