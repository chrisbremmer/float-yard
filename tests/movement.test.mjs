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
