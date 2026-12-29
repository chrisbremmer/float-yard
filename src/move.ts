import { blocks, height, type Block } from './layout.ts'

export const step = 1 / 120
// The world is in metres. Only the server-style gravity setting is in 40 units/m.
const radius = 0.34,
  upright = 1.8,
  low = 1.0,
  lift = (upright - low) / 2
const launch = 6.5,
  run = 6,
  walk = 2.625,
  creep = 2.125,
  maxSpeed = 7.5
const maxStep = 0.18,
  eps = 1e-7
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(x, hi))

export const spawn = () => ({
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
  gravity: 400,
  autoHop: true,
  jumpHeld: false,
  jumpBuffer: 0,
  tuck: 0,
  recovery: 0,
})
export type Player = ReturnType<typeof spawn>

// The widest possible horizontal step is 6.25 cm. Test in each block's
// own axes so the tilted training pillars slide like the rest of the walls.
const solids = blocks.map((b) => ({
  ...b,
  cos: Math.cos(b.angle ?? 0),
  sin: Math.sin(b.angle ?? 0),
  ex: b.w / 2 + radius,
  ez: b.d / 2 + radius,
}))
type Solid = (typeof solids)[number]
function overlaps(p: Player, b: Solid) {
  const dx = p.x - b.x,
    dz = p.z - b.z
  return Math.abs(dx * b.cos - dz * b.sin) < b.ex - eps && Math.abs(dx * b.sin + dz * b.cos) < b.ez - eps
}
// Use the uphill edge of the feet instead of the centre. Otherwise the
// leading edge hits the platform before reaching the top of a ramp.
function top(b: Block, z: number) {
  return height(b, z - radius)
}

function posture(p: Player, down: boolean) {
  if (down && !p.duck) {
    p.duck = true
    // Contract about the centre during a jump. Releasing crouch must undo
    // the same displacement, so tapping in midair cannot create extra lift.
    p.tuck = p.ground ? 0 : lift
    p.y += p.tuck
    p.eye -= p.tuck
  } else if (!down && p.duck) {
    const feet = p.y - p.tuck
    const blocked =
      feet < -eps ||
      solids.some((b) => b.y < feet + upright - eps && top(b, p.z) > feet + eps && overlaps(p, b))
    if (!blocked) {
      p.y = feet
      p.eye += p.tuck
      p.tuck = 0
      p.duck = false
    }
  }
  const target = p.duck ? 0.8 : 1.6
  p.eye += (target - p.eye) * (p.ground ? 0.16 : 0.32)
  if (!p.ground && p.duck) p.eye = Math.min(p.eye, low - 0.05)
}

// During a grounded crouch the hull follows the easing camera down.
// Keep the viewpoint inside collision even beside an overhang.
function hullHeight(p: Player) {
  return p.duck ? Math.max(low, p.eye + 0.05) : upright
}

function horizontal(p: Player, keys: ReadonlySet<string>) {
  const forward = +keys.has('KeyW') - +keys.has('KeyS')
  const right = +keys.has('KeyD') - +keys.has('KeyA')
  const norm = Math.hypot(forward, right) || 1
  const dx = (right * Math.cos(p.yaw) - forward * Math.sin(p.yaw)) / norm
  const dz = (-forward * Math.cos(p.yaw) - right * Math.sin(p.yaw)) / norm
  if (p.ground) {
    const speed = Math.hypot(p.vx, p.vz)
    const damp = speed ? Math.max(0, 1 - (step * 5 * Math.max(speed, 2)) / speed) : 0
    p.vx *= damp
    p.vz *= damp
  }
  const slow = keys.has('ShiftLeft') || keys.has('ShiftRight')
  const target = p.duck ? creep : slow ? walk : run
  // Cap only the projection along the requested direction in the air.
  // A strafe plus a measured turn can build speed. W alone cannot.
  const room = (p.ground ? target : 0.9) - dx * p.vx - dz * p.vz
  const add = clamp(room, 0, step * (p.ground ? 9 * target : 36))
  p.vx += dx * add
  p.vz += dz * add
  const cap = Math.max(1, Math.hypot(p.vx, p.vz) / maxSpeed)
  p.vx /= cap
  p.vz /= cap
}

function slide(p: Player) {
  const head = p.y + hullHeight(p)
  const reach = p.y + (p.ground ? maxStep : 0) + eps
  const startX = p.x,
    startZ = p.z
  p.x += p.vx * step
  p.z += p.vz * step
  for (let pass = 0; pass < 4; pass++) {
    let blocked = false
    for (const b of solids) {
      if (b.y >= head - eps || top(b, p.z) <= reach || !overlaps(p, b)) continue
      const dx = p.x - b.x,
        dz = p.z - b.z
      const x = dx * b.cos - dz * b.sin,
        z = dx * b.sin + dz * b.cos
      // Push back through the face crossed, keeping all tangential speed.
      const startLocalX = (startX - b.x) * b.cos - (startZ - b.z) * b.sin
      const startLocalZ = (startX - b.x) * b.sin + (startZ - b.z) * b.cos
      // An airborne player can descend onto an incline while already over
      // its footprint. That is a floor contact, never a hit on its far end.
      if (b.ramp && Math.abs(startLocalX) < b.ex - eps && Math.abs(startLocalZ) < b.ez - eps) continue
      const faceX =
        Math.abs(startLocalX) >= b.ex - eps &&
        (Math.abs(startLocalZ) < b.ez - eps || b.ex - Math.abs(x) < b.ez - Math.abs(z))
      const side = Math.sign(faceX ? x : z) || 1
      const nx = side * (faceX ? b.cos : b.sin),
        nz = side * (faceX ? -b.sin : b.cos)
      const penetration = faceX ? b.ex - Math.abs(x) : b.ez - Math.abs(z)
      p.x += nx * penetration
      p.z += nz * penetration
      const into = Math.min(0, p.vx * nx + p.vz * nz)
      p.vx -= into * nx
      p.vz -= into * nz
      blocked = true
    }
    if (!blocked) break
  }
  if (p.x < -20 || p.x > 20) p.vx = 0
  if (p.z < -41 || p.z > 12) p.vz = 0
  p.x = clamp(p.x, -20, 20)
  p.z = clamp(p.z, -41, 12)
}

function vertical(p: Player) {
  const hull = hullHeight(p)
  let floor = 0,
    ceiling = Infinity
  for (const b of solids) {
    if (!overlaps(p, b)) continue
    const roof = top(b, p.z)
    if (roof <= p.y + (p.ground || b.ramp ? maxStep : 0) + eps) floor = Math.max(floor, roof)
    if (b.y >= p.y + hull - eps) ceiling = Math.min(ceiling, b.y - hull)
  }
  const gravity = p.gravity / 40
  p.y += p.vy * step - 0.5 * gravity * step * step
  p.vy -= gravity * step
  if (p.y >= ceiling) {
    p.y = ceiling
    p.vy = Math.min(p.vy, 0)
  }
  const landed = p.y <= floor + (p.ground ? 0.08 : eps) && (p.vy <= 0 || p.y < floor - eps)
  if (landed) {
    if (!p.ground) p.recovery = 0.3
    p.y = floor
    p.vy = 0
    p.tuck = 0
  }
  p.ground = landed
}

export function advance(p: Player, keys: ReadonlySet<string>) {
  const held = keys.has('Space')
  if (held && (!p.jumpHeld || p.autoHop)) p.jumpBuffer = 5
  p.jumpHeld = held
  // A press up to four fixed steps (33 ms) before landing survives.
  // Jump before friction. Manual hops need 300 ms to recover full height.
  if (p.ground && p.jumpBuffer) {
    p.vy = launch * (p.autoHop ? 1 : 1 - (0.1 * p.recovery) / 0.3)
    p.ground = false
    p.jumpBuffer = 0
  }
  if (p.jumpBuffer) p.jumpBuffer--
  if (p.ground) p.recovery = Math.max(0, p.recovery - step)
  posture(p, keys.has('KeyC') || keys.has('ControlLeft'))
  horizontal(p, keys)
  slide(p)
  vertical(p)
}
