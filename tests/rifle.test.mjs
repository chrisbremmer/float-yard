import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Rifle, cycle, capacity, reloadTicks } from '../src/rifle.ts'
const still = { ground: true, duck: false, vx: 0, vz: 0 }
function simulate(n, held, p = still, gun = new Rifle()) {
  const cues = [],
    shots = []
  for (let t = 0; t < n; t++) {
    if (
      gun.tick(
        p,
        held,
        (c) => cues.push([t + 1, c]),
        () => 0.5,
      )
    )
      shots.push(t)
  }
  return { gun, cues, shots }
}
test('full magazine, cadence and one empty click on held trigger', () => {
  const { shots, cues, gun } = simulate(600, true)
  assert.deepEqual(
    shots,
    Array.from({ length: capacity }, (_, i) => i * cycle),
  )
  assert.deepEqual(cues, [[capacity * cycle + 1, 'dry']])
  assert.equal(gun.ammo, 0)
})
test('reload locks firing throughout three distinct mechanical cues', () => {
  const { gun } = simulate(42, true)
  gun.reload()
  const { cues, shots } = simulate(reloadTicks, true, still, gun)
  assert.deepEqual(cues, [
    [53, 'pull'],
    [160, 'insert'],
    [210, 'rack'],
  ])
  assert.equal(shots.length, 0)
  assert.equal(gun.ammo, capacity)
  assert.equal(simulate(1, true, still, gun).shots.length, 1)
})
test('first shot is tight, braking restores the band but not accumulated spread', () => {
  const gun = new Rifle()
  const fresh = gun.spread(still)
  assert.ok(fresh < gun.spread({ ...still, vx: 3.01 }))
  assert.equal(fresh, gun.spread({ ...still, vx: 3 }))
  assert.ok(gun.spread({ ...still, ground: false }) > gun.spread({ ...still, vx: 6 }))
  simulate(80, true, still, gun)
  assert.ok(gun.spread(still) > fresh && gun.pitch > 0.03)
  simulate(180, false, still, gun)
  assert.equal(gun.spread(still), fresh)
  assert.ok(gun.pitch < 0.001)
})
test('crouch controls sustained fire without changing first-shot accuracy', () => {
  const { gun } = simulate(100, true)
  assert.ok(simulate(100, true, { ...still, duck: true }).gun.pitch < gun.pitch)
})
test('brief trigger edges fire once even between updates', () => {
  const gun = new Rifle()
  gun.press()
  assert.equal(simulate(12, false, still, gun).shots.length, 1)
  gun.press()
  assert.deepEqual(simulate(50, false, still, gun).shots, [2])
})
test('reloading counts rounds at contact, holds bolt lock and ignores repeated reloads', () => {
  const { gun } = simulate(1, true)
  simulate(12, false, still, gun)
  gun.reload()
  simulate(165, false, still, gun)
  assert.equal(gun.ammo, 23)
  gun.reload()
  simulate(1, false, still, gun)
  assert.equal(gun.ammo, 24)
  assert.equal(gun.reloadAge, 166)
  assert.deepEqual(simulate(111, true, still, gun).shots, [110])
})

test('controller braking restores first-shot grouping before it reaches zero', async () => {
  const { spawn, advance } = await import('../src/move.ts')
  const rifle = new Rifle()
  const initial = { ...spawn(), vx: 6 }
  const coast = { ...initial },
    brake = { ...initial }
  for (let i = 0; i < 5; i++) {
    advance(coast, new Set())
    advance(brake, new Set(['KeyA']))
  }
  assert.ok(brake.vx > 0 && brake.vx <= 3)
  assert.ok(rifle.spread(brake) < rifle.spread(coast) / 10)
  assert.equal(rifle.spread(brake), rifle.spread(still))
})
