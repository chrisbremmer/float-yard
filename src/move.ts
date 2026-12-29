import { blocks, height, type Block } from './layout.ts'

export const step = 1 / 120
const radius = 0.34,
  gravity = 10,
  launch = 6.5
const clamp = (a: number, lo: number, hi: number) => Math.max(lo, Math.min(a, hi))
const start = () => ({
  x: 0,
  y: 6,
  z: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  ground: true,
  duck: false,
  eye: 1.6,
  yaw: 0,
  pitch: -0.325,
})
export type Player = ReturnType<typeof start>
export const spawn = start

function overlaps(p: Player, b: Block) {
  const dx = p.x - b.x,
    dz = p.z - b.z
  const cos = Math.cos(b.angle ?? 0),
    sin = Math.sin(b.angle ?? 0)
  return Math.abs(dx * cos - dz * sin) < b.w / 2 + radius && Math.abs(dx * sin + dz * cos) < b.d / 2 + radius
}
function moveAxis(p: Player, key: 'x' | 'z', v: 'vx' | 'vz') {
  const before = p[key]
  p[key] += p[v] * step
  for (const b of blocks) {
    if (!overlaps(p, b) || p.y + (p.duck ? 1.1 : 1.8) <= b.y) continue
    const rise = height(b, p.z - radius) - p.y
    if (rise <= 0.0001) continue
    if (p.ground && rise < 0.12) {
      p.y += rise
      continue
    }
    p[key] = before
    p[v] = 0
    break
  }
}
// Fixed steps keep travel distance and ramp contact independent of display FPS.
export function advance(p: Player, keys: ReadonlySet<string>) {
  const key = (code: string) => Number(keys.has(code))
  p.duck = keys.has('KeyC') || blocks.some((b) => overlaps(p, b) && b.y >= p.y + 1.1 && b.y < p.y + 1.8)
  p.eye += ((p.duck ? 0.91 : 1.6) - p.eye) * 0.16
  const forward = key('KeyW') - key('KeyS'),
    right = key('KeyD') - key('KeyA')
  const length = Math.hypot(forward, right) || 1
  const dx = (right * Math.cos(p.yaw) - forward * Math.sin(p.yaw)) / length
  const dz = (-forward * Math.cos(p.yaw) - right * Math.sin(p.yaw)) / length
  if (p.ground && keys.has('Space')) {
    p.vy = launch
    p.ground = false
  }
  if (p.ground) {
    const speed = Math.hypot(p.vx, p.vz)
    const damp = speed ? Math.max(0, 1 - (step * 5 * Math.max(speed, 2)) / speed) : 0
    p.vx *= damp
    p.vz *= damp
  }
  const limit = p.duck ? 2.4 : key('ShiftLeft') ? 3 : 6
  const add = clamp((p.ground ? limit : 1.1) - dx * p.vx - dz * p.vz, 0, step * (p.ground ? 54 : 23))
  p.vx += dx * add
  p.vz += dz * add
  const cap = Math.max(1, Math.hypot(p.vx, p.vz) / 7.5)
  p.vx /= cap
  p.vz /= cap
  moveAxis(p, 'x', 'vx')
  moveAxis(p, 'z', 'vz')
  p.x = clamp(p.x, -20, 20)
  p.z = clamp(p.z, -41, 12)
  let floor = 0,
    ceiling = Infinity
  for (const b of blocks) {
    if (!overlaps(p, b)) continue
    if (height(b, p.z - radius) <= p.y + 0.0001) floor = Math.max(floor, height(b, p.z - radius))
    if (b.y > p.y) ceiling = Math.min(ceiling, b.y - (p.duck ? 1.1 : 1.8))
  }
  p.y += p.vy * step - 0.5 * gravity * step * step
  p.vy -= gravity * step
  if (p.y >= ceiling) {
    p.y = ceiling
    p.vy = Math.min(p.vy, 0)
  }
  p.ground = p.y <= floor + (p.ground ? 0.08 : 0)
  if (p.ground) {
    p.y = floor
    p.vy = 0
  }
}
