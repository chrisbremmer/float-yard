import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, advance } from '../src/move.ts'
function walk(p, n, ...codes) {
  const keys = new Set(codes)
  for (let i = 0; i < n; i++) advance(p, keys)
}
test('stationary jump reaches 2.1125 metres at 650 ms and returns to deck', () => {
  const p = spawn()
  walk(p, 78, 'Space')
  assert.ok(Math.abs(p.y - 8.1125) < 1e-6)
  walk(p, 79)
  assert.equal(p.y, 6)
  assert.ok(p.ground)
})
test('a ground approach stops at the central column', () => {
  const p = { ...spawn(), x: -0.81, z: -6, y: 0 }
  walk(p, 200, 'KeyW')
  assert.ok(p.z > -10.5 && p.z < -9.8)
  assert.equal(p.y, 0)
})
test('player can reach the back ledge by ramp and return to the sand', () => {
  const p = { ...spawn(), x: -5.75, z: -23, y: 0 }
  walk(p, 168, 'KeyW')
  assert.equal(p.y, 2.95)
  walk(p, 195, 'KeyS')
  assert.equal(p.y, 0)
})
test('crouching under a roof and jumping respects the ceiling', () => {
  const p = { ...spawn(), x: -12, z: -22, y: 0 }
  walk(p, 60, 'Space', 'KeyC')
  assert.ok(p.y <= 1.751 && p.y > 1)
  walk(p, 1)
  assert.ok(p.duck)
  walk(p, 100)
  assert.ok(p.ground && !p.duck)
})
test('diagonal movement has no running speed bonus', () => {
  const p = { ...spawn(), x: -3, z: -20, y: 0 }
  walk(p, 32, 'KeyW', 'KeyD')
  assert.ok(Math.abs(Math.hypot(p.vx, p.vz) - 6) < 1e-5)
})

test('changing gravity preserves launch speed and yields the intended arcs', () => {
  for (const [gravity, frames, height] of [
    [400, 156, 2.1125],
    [700, 90, 1.20703125],
    [800, 78, 1.05625],
  ]) {
    const p = { ...spawn(), gravity }
    walk(p, frames / 2, 'Space')
    assert.ok(Math.abs(p.y - 6 - height) < 1e-6)
    walk(p, frames / 2 - 1)
    assert.equal(p.ground, false)
    walk(p, 1)
    assert.equal(p.ground, true)
    assert.equal(p.y, 6)
  }
})

test('counter-step beats coasting into the rifle accuracy band', () => {
  for (const [keys, ticks] of [
    [[], 17],
    [['KeyA', 'KeyD'], 17],
    [['KeyA'], 5],
  ]) {
    const p = { ...spawn(), vx: 6 }
    walk(p, ticks - 1, ...keys)
    assert.ok(p.vx > 3)
    walk(p, 1, ...keys)
    assert.ok(p.vx < 3 && p.vx > 0)
  }
})

test('manual hop accepts a 4-tick pre-landing tap but rejects a 5-tick early tap', () => {
  for (const early of [4, 5]) {
    const p = { ...spawn(), gravity: 800, autoHop: false }
    walk(p, 1, 'Space')
    walk(p, 77 - early)
    walk(p, 1, 'Space')
    walk(p, early)
    assert.equal(p.ground, early === 5)
    if (!p.ground) assert.ok(Math.abs(p.vy - (6.5 * 0.9 - 20 / 120)) < 1e-6)
    walk(p, 140)
    walk(p, 1, 'Space')
    assert.ok(Math.abs(p.vy - (6.5 - 20 / 120)) < 1e-6)
  }
})

test('auto-hop bypasses braking and fatigue while manual mode requires fresh input', () => {
  for (const autoHop of [true, false]) {
    const p = { ...spawn(), x: -3, z: -15, y: 0, vx: 6, gravity: 800, autoHop }
    walk(p, 79, 'Space')
    assert.equal(p.ground, !autoHop)
    if (autoHop) {
      assert.equal(p.vx, 6)
      assert.ok(Math.abs(p.vy - (6.5 - 20 / 120)) < 1e-6)
    } else assert.ok(p.vx < 6)
  }
})

test('air direction limits allow measured turning without infinite acceleration', () => {
  const p = { ...spawn(), x: 0, z: -15, y: 0, vx: 6 }
  walk(p, 10, 'Space', 'KeyD')
  assert.equal(p.vx, 6)
  walk(p, 3, 'KeyW')
  assert.ok(Math.abs(p.vz + 0.9) < 1e-6)
  assert.equal(p.vx, 6)
  for (let i = 0; i < 100; i++) {
    p.yaw = Math.atan2(-p.vz, p.vx) - 0.08
    walk(p, 1, 'KeyW')
    assert.ok(Math.hypot(p.vx, p.vz) <= 7.500001)
  }
  assert.ok(Math.hypot(p.vx, p.vz) > 7)
})

test('air tuck adds 40 centimetres of clearance but repeated taps cannot add altitude', () => {
  const reference = spawn(),
    p = spawn()
  walk(p, 1, 'Space')
  walk(reference, 1, 'Space')
  for (let i = 0; i < 60; i++) {
    walk(p, 1, i % 2 === 0 ? 'ControlLeft' : 'KeyC')
    walk(reference, 1)
    assert.ok(Math.abs(p.y - reference.y - 0.4) < 1e-6)
    assert.equal(p.vy, reference.vy)
    walk(p, 1)
    walk(reference, 1)
    assert.ok(Math.abs(p.y - reference.y) < 1e-6)
  }
})

test('only a tucked jump clears the 2.4 metre side block at gravity 400', () => {
  for (const tuck of [true, false]) {
    const p = { ...spawn(), x: 11, z: 10, y: 0, vz: -3 }
    walk(p, 1, 'Space')
    walk(p, 45)
    walk(p, 55, ...(tuck ? ['KeyC'] : []))
    assert.equal(p.y === 2.4, tuck)
  }
})

test('walk and crouch scale speed independently', () => {
  for (const [key, expected] of [
    ['ShiftLeft', 2.625],
    ['ControlLeft', 2.125],
    ['KeyC', 2.125],
  ]) {
    const p = spawn()
    walk(p, 30, 'KeyS', key)
    assert.ok(Math.abs(p.vz - expected) < 1e-6)
  }
})

test('crossing an angled wall preserves lateral movement', () => {
  const p = { ...spawn(), x: -0.5, z: -10, y: 0, vx: 3, vz: -5, ground: false }
  walk(p, 10, 'KeyW', 'KeyD')
  assert.ok(p.vx > 2)
  assert.ok(p.z > -10.3)
  assert.ok(p.x > -0.3)
})

test('descending onto an incline cannot eject a player to the ramp base', () => {
  const p = { ...spawn(), x: -5.75, z: -26, y: 2.95 * (2.34 / 6.2) + 0.009, vz: -6, vy: -0.5, ground: false }
  walk(p, 1)
  assert.ok(p.ground)
  assert.ok(Math.abs(p.z + 26.05) < 1e-6)
})

test('grounded crouch eases the camera without lifting the feet', () => {
  const p = spawn()
  walk(p, 1, 'KeyC')
  assert.ok(p.eye > 1.4 && p.eye < 1.6)
  walk(p, 30, 'KeyC')
  assert.ok(Math.abs(p.eye - 0.8) < 0.01)
  assert.equal(p.y, 6)
  walk(p, 31)
  assert.ok(Math.abs(p.eye - 1.6) < 0.01)
})
