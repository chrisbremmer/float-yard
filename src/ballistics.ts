import { blocks } from './layout.ts'
import type { Pose } from './protocol.ts'
import type { Rifle, Shot } from './rifle.ts'

// The one hit test. Pure, so the guest predicts impacts with exactly the
// arithmetic the host uses to award damage.
export type Vector = { x: number; y: number; z: number }
export type Part = 'head' | 'body' | 'limb'
export type Cast = { part: Part | null; damage: number; distance: number; point: Vector | null }
export type Volume = { part: Part; x: number; y: number; z: number; w: number; h: number; d: number }
type Looker = { x: number; y: number; z: number; eye: number; yaw: number; pitch: number }

export const damages: Record<Part, number> = { head: 100, body: 27, limb: 23 }
const cover = blocks.map((b) => ({ ...b, c: Math.cos(b.angle ?? 0), s: Math.sin(b.angle ?? 0) }))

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

// Boxes in the player's own frame: origin at the feet, -Z ahead, turned by yaw.
// x and z are centres, y is the underside. Listed in order of precedence.
export function volumes({ eye }: Pick<Pose, 'eye'>): Volume[] {
  // A crouch pushes the hips back. The front face stays where it was.
  const k = Math.max(0, Math.min(1, (1.6 - eye) / 0.8))
  return [
    { part: 'head', x: 0, y: eye - 0.145, z: -0.21, w: 0.29, h: 0.31, d: 0.31 },
    { part: 'body', x: 0, y: eye * 0.41, z: -0.075 + 0.1 * k, w: 0.54, h: eye * 0.59 - 0.11, d: 0.42 + 0.2 * k },
    { part: 'limb', x: 0, y: 0, z: 0, w: 0.43, h: eye * 0.41, d: 0.44 },
  ]
}

// Same YXZ rotation as the camera. Recoil displaces aim before applying this
// shot's local cone.
export function aim(p: Looker, gun: Pick<Rifle, 'yaw' | 'pitch'>, shot: Shot): { o: Vector; v: Vector } {
  const yaw = p.yaw + gun.yaw,
    pitch = Math.min(1.56, p.pitch + gun.pitch)
  const y = shot.y * Math.cos(pitch) + Math.sin(pitch)
  const z = shot.y * Math.sin(pitch) - Math.cos(pitch)
  const len = Math.hypot(shot.x, y, z)
  return {
    o: { x: p.x, y: p.y + p.eye, z: p.z },
    v: {
      x: (shot.x * Math.cos(yaw) + z * Math.sin(yaw)) / len,
      y: y / len,
      z: (z * Math.cos(yaw) - shot.x * Math.sin(yaw)) / len,
    },
  }
}

export function cast(
  p: Looker,
  gun: Pick<Rifle, 'yaw' | 'pitch'>,
  shot: Shot,
  target: Pick<Pose, 'x' | 'y' | 'z' | 'eye' | 'yaw'> | null,
): Cast {
  const { o, v } = aim(p, gun, shot)
  let distance = wallDistance(o, v),
    part: Part | null = null
  if (target) {
    const x = o.x - target.x,
      y = o.y - target.y,
      z = o.z - target.z
    const c = Math.cos(target.yaw),
      s = Math.sin(target.yaw)
    for (const b of volumes(target)) {
      const hit = prism(
        x * c - z * s - b.x,
        y - b.y,
        z * c + x * s - b.z,
        v.x * c - v.z * s,
        v.y,
        v.z * c + v.x * s,
        b.w,
        b.h,
        b.d,
      )
      if (hit < distance) {
        distance = hit
        part = b.part
      }
    }
  }
  return {
    part,
    damage: part ? damages[part] : 0,
    distance,
    point: Number.isFinite(distance)
      ? { x: o.x + v.x * distance, y: o.y + v.y * distance, z: o.z + v.z * distance }
      : null,
  }
}
