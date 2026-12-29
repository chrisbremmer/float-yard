import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aim, cast, volumes, wallDistance } from '../src/ballistics.ts'
import { advance, spawn } from '../src/move.ts'

const still = { yaw: 0, pitch: 0 }
const dead = { x: 0, y: 0 } // a shot with no spread
const at = (x, y, z, extra = {}) => Object.assign(spawn(), { x, y, z, pitch: 0, ...extra })
function aimed(from, x, y, z) {
  const dx = x - from.x,
    dy = y - from.y - from.eye,
    dz = z - from.z
  return { ...from, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) }
}
const shoot = (from, target, x, y, z) => cast(aimed(from, x, y, z), still, dead, target)
// World centre of a hit volume
function centre(p, part) {
  const v = volumes(p).find((v) => v.part === part)
  const c = Math.cos(p.yaw),
    s = Math.sin(p.yaw)
  return [p.x + v.x * c + v.z * s, p.y + v.y + v.h / 2, p.z + v.z * c - v.x * s]
}

test('slope, ground and sight port occlude only where solid', () => {
  const down = { x: 0, y: -1, z: 0 },
    forward = { x: 0, y: 0, z: -1 }
  assert.ok(Math.abs(wallDistance({ x: -5.75, y: 10, z: -27.1 }, down) - 8.525) < 1e-6)
  assert.equal(wallDistance({ x: 0, y: 5, z: -18 }, down), 5)
  assert.equal(wallDistance({ x: 5.05, y: 4, z: -32 }, forward), Infinity)
  assert.ok(wallDistance({ x: 5.05, y: 5.5, z: -32 }, forward) < 3)
})

test('aim matches the camera rotation with recoil and cone applied', () => {
  const p = at(0, 0, 0, { yaw: Math.PI / 2, pitch: 0.1 })
  const { o, v } = aim(p, { yaw: 0, pitch: 0.2 }, dead)
  assert.deepEqual(o, { x: 0, y: 1.6, z: 0 })
  assert.ok(Math.abs(v.x + Math.cos(0.3)) < 1e-12 && Math.abs(v.y - Math.sin(0.3)) < 1e-12)
  assert.ok(Math.abs(v.z) < 1e-12)
  const cone = aim(at(0, 0, 0), still, { x: 0.02, y: 0 }).v
  assert.ok(Math.abs(cone.x / -cone.z - 0.02) < 1e-12)
})

test('a pillar hides a player up to its edge, and only up to its edge', () => {
  // Pillar at (1.43, -20.3), 1.5 m wide. Shoot parallel to X past its near face.
  const target = at(6, 0, -20.3)
  assert.equal(shoot(at(-4, 0, -20.3), target, 6, 1, -20.3).part, null)
  // Find where the shot from a sliding shooter first gets through.
  let first
  for (let z = -20.3; z < -16 && first === undefined; z += 0.01) {
    const hit = shoot(at(-4, 0, z), target, 6, 1, -20.3)
    if (hit.part) first = z
    else assert.ok(hit.point.x < 2.3, 'stopped by the pillar, not beyond it')
  }
  assert.ok(first > -19.2 && first < -18, 'opens at the visible edge, got ' + first)
  // Once open it stays open: there is no sliver of invisible stone.
  for (let z = first; z < -16; z += 0.05) assert.equal(shoot(at(-4, 0, z), target, 6, 1, -20.3).part, 'body')
})

test('walls, ramps, ground and roofs stop bullets', () => {
  const ramp = [-5.75, -27.1]
  // From the side at ankle height through the thick end, then over the thin end.
  assert.equal(shoot(at(-9, 0, -30), at(-3, 0, -30), -3, 0.8, -30).part, null)
  assert.equal(shoot(at(-9, 0, -24.4), at(-3, 0, -24.4), -3, 1, -24.4).part, 'body')
  // Standing on the incline: its own slope must not swallow a shot from in front.
  const up = at(ramp[0], 1.475 + 0.17, ramp[1])
  assert.equal(shoot(at(-5.75, 0, -18), up, ...centre(up, 'body')).part, 'body')
  // Back parapet, both flanks
  assert.equal(shoot(at(2, 0, -30), at(2, 0, -39), 2, 1, -39).part, null)
  assert.equal(shoot(at(-10.95, 0, -15), at(-12.8, 6.53, -22.3), -12.8, 6.6, -22.3).part, null)
})

test('head and body separate on standing, crouched, jumping, tucked and reloading targets', () => {
  const poses = { standing: at(0, 0, -18, { yaw: 0.7 }) }
  const crouch = at(0, 0, -18, { yaw: 0.7 })
  for (let i = 0; i < 90; i++) advance(crouch, new Set(['KeyC']))
  poses.crouched = crouch
  const jump = at(0, 0, -18, { yaw: 0.7 })
  for (let i = 0; i < 60; i++) advance(jump, new Set(['Space']))
  assert.ok(jump.y > 1.5)
  poses.jumping = { ...jump }
  for (let i = 0; i < 20; i++) advance(jump, new Set(['KeyC']))
  assert.ok(jump.tuck > 0)
  poses.tucked = jump
  poses.reloading = { ...poses.standing, reload: 0.5 }
  for (const [name, p] of Object.entries(poses)) {
    for (const from of [at(-6, 0, -18), at(2.5, 0, -12), at(5, 0, -14)]) {
      const head = shoot(from, p, ...centre(p, 'head'))
      // Below and close behind a tucked jumper, the hips really do hide the
      // head. Every other angle must reach it.
      const behind = (from.x - p.x) * Math.sin(p.yaw) + (from.z - p.z) * Math.cos(p.yaw) > 0
      const under = name === 'tucked' && behind && Math.hypot(from.x - p.x, from.z - p.z) < 8
      assert.equal(head.part, under ? 'body' : 'head', name)
      assert.equal(head.damage, under ? 27 : 100)
      const body = shoot(from, p, p.x, p.y + p.eye * 0.6, p.z)
      assert.equal(body.part, 'body', name)
      assert.equal(body.damage, 27)
      const leg = shoot(from, p, p.x, p.y + p.eye * 0.2, p.z)
      assert.equal(leg.part, 'limb', name)
      assert.equal(leg.damage, 23)
      assert.equal(shoot(from, p, p.x, p.y + p.eye + 0.3, p.z).part, null, name + ' over the cap')
    }
  }
  // A tucked jumper really has pulled their feet up.
  assert.equal(shoot(at(-6, 0, -18), jump, jump.x, jump.y - 0.1, jump.z).part, null)
})

test('volumes describe one unbroken body from the feet to the crown', () => {
  for (const eye of [0.8, 1.2, 1.6]) {
    const [head, body, limb] = volumes({ eye })
    assert.equal(limb.y, 0)
    assert.ok(Math.abs(limb.y + limb.h - body.y) < 1e-9)
    assert.ok(body.y + body.h >= head.y - 1e-9)
    assert.ok(Math.abs(head.y + head.h - eye - 0.165) < 1e-9)
  }
})

test('crouching extends the body backwards only, and standing is unchanged', () => {
  const body = (eye) => volumes({ eye }).find((v) => v.part === 'body')
  const { z, d } = body(1.6)
  assert.deepEqual([z, d], [-0.075, 0.42])
  const low = body(0.8)
  assert.ok(Math.abs(low.z - low.d / 2 - (z - d / 2)) < 1e-9, 'same front face')
  assert.ok(Math.abs(low.z + low.d / 2 - 0.335) < 1e-9, 'hips covered')
  // A shot down through the hips, behind the old volume
  const crouched = at(0, 0, -18, { eye: 0.8 })
  const side = (p) => shoot(at(-6, 0, -17.72), p, 0, p.eye * 0.6, -17.72).part
  assert.equal(side(crouched), 'body')
  assert.equal(side(at(0, 0, -18)), null)
})

test('a miss reports the wall it reached, and the sky reports nothing', () => {
  const wall = shoot(at(-4, 0, -20.3), null, 1.43, 1.6, -20.3)
  assert.equal(wall.damage, 0)
  assert.ok(Math.abs(wall.point.x - 0.68) < 0.02)
  const sky = cast(at(0, 0, -18, { pitch: 1.5 }), still, dead, null)
  assert.equal(sky.point, null)
  assert.equal(sky.distance, Infinity)
})
