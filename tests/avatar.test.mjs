import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { volumes } from '../src/ballistics.ts'
import { createAvatar, floorBelow } from '../src/avatar.ts'
import { advance, spawn } from '../src/move.ts'
import { blocks, height } from '../src/layout.ts'

const base = {
  t: 0, x: -1, y: 0, z: -16, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, eye: 1.6, duck: false,
  ground: true, tuck: 0, reload: -1, dead: false, shotAge: 9, deadAge: 0,
}
const crouch = { eye: 0.8, duck: true }
const dt = 1 / 120
function settle(avatar, pose, frames = 60) {
  const r = { ...base, ...pose }
  for (let i = 0; i < frames; i++) {
    if (r.dead) r.deadAge += dt
    avatar.update(r, dt, i * dt)
  }
  return r
}
function bounds(meshes) {
  const box = new T.Box3()
  for (const m of meshes) box.expandByObject(m, true)
  return box
}
const boots = (a) => a.parts.legs.map((l) => l.boot)
const heads = (a) => bounds([a.parts.head]).getCenter(new T.Vector3())

test('model faces the way the player aims, rifle in the right hand', () => {
  for (const yaw of [0, 0.7, Math.PI / 2, -2.4]) {
    let level = 0
    for (const pitch of [0, 0.6, -0.6]) {
      const avatar = createAvatar()
      const r = settle(avatar, { yaw, pitch })
      const tip = avatar.muzzle(new T.Vector3())
      const head = heads(avatar)
      const away = tip.clone().sub(head)
      const forward = new T.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
      const right = new T.Vector3(Math.cos(yaw), 0, -Math.sin(yaw))
      assert.ok(away.dot(forward) > 0.4, `yaw ${yaw} pitch ${pitch}`)
      assert.ok(away.dot(right) > 0.02 && away.dot(right) < 0.2)
      const rise = tip.y - level
      if (!pitch) level = tip.y
      else assert.ok(rise * Math.sign(pitch) > 0.3, `pitch ${pitch} raises the muzzle ${rise}`)
      assert.ok(Math.hypot(head.x - r.x, head.z - r.z) < 0.35)
    }
  }
})

test('head stays on the head box and boots on the leg box in every stance', () => {
  const poses = [
    {}, crouch, { eye: 1.2, duck: true }, { pitch: 0.6 }, { pitch: -0.6 }, { ...crouch, pitch: 0.5 },
    { ...crouch, pitch: -0.5 }, { ground: false, vy: 4, y: 1 }, { ground: false, vy: -4, y: 1 },
    { ...crouch, ground: false, vy: 1, y: 1.4, tuck: 0.4 },
  ]
  for (const pose of poses) {
    const avatar = createAvatar()
    const r = settle(avatar, pose)
    const at = heads(avatar).sub(new T.Vector3(r.x, r.y, r.z))
    const label = JSON.stringify(pose) + ' ' + at.toArray().map((n) => n.toFixed(3))
    assert.ok(Math.abs(at.x) < 0.03, label)
    assert.ok(Math.abs(at.y - r.eye - 0.01) < 0.06, label)
    assert.ok(Math.abs(at.z + 0.21) < 0.06, label)
    const sole = bounds(boots(avatar)).min.y - r.y
    assert.ok(sole > -0.035 && sole < (r.ground ? 0.03 : 0.11), label + ' sole ' + sole)
  }
})

test('planted boots hold still in the world while running, strafing and backing up', () => {
  for (const [vx, vz, limit] of [[0, -6, 0.6], [6, 0, 0.6], [0, 6, 0.6], [-2.6, 0, 0.35], [2.1, 0, 0.35]]) {
    const avatar = createAvatar()
    const r = { ...base, vx, vz, x: -vx / 2, z: -16 - vz / 2, ...(vx === 2.1 ? crouch : {}) }
    const last = [null, null]
    let slip = 0, planted = 0
    for (let i = 0; i < 120; i++) {
      r.x += vx * dt
      r.z += vz * dt
      avatar.update(r, dt, i * dt)
      if (i < 40) continue
      boots(avatar).forEach((boot, k) => {
        const p = boot.getWorldPosition(new T.Vector3())
        const down = p.y < 0.1125
        if (down && last[k]) {
          slip += Math.hypot(p.x - last[k].x, p.z - last[k].z)
          planted++
        }
        last[k] = down ? p : null
      })
    }
    assert.ok(planted > 8, `speed ${vx},${vz} planted ${planted}`)
    assert.ok(slip / planted / dt < limit, `speed ${vx},${vz} slips at ${slip / planted / dt} m/s`)
  }
})

test('one running footfall every 1.88 metres', () => {
  const avatar = createAvatar(() => 0)
  const r = { ...base, vz: -6 }
  let strikes = 0
  const up = [false, false]
  for (let i = 0; i < 1880 * 0.12 * 10 / 6; i++) {
    r.z -= 6 * dt
    avatar.update(r, dt, i * dt)
    boots(avatar).forEach((b, k) => {
      const down = b.getWorldPosition(new T.Vector3()).y < 0.113
      if (down && up[k]) strikes++
      up[k] = !down
    })
  }
  assert.ok(Math.abs(strikes - 10) <= 1, 'strikes ' + strikes)
})

test('a body ends lying on whatever is below, from the ground or the air', () => {
  for (const [pose, floor] of [
    [{}, 0], [crouch, 0], [{ ground: false, y: 3 }, 0], [{ x: 1.43, z: -20.3, y: 5, ground: false }, 3.28],
  ]) {
    const avatar = createAvatar()
    settle(avatar, pose, 5)
    const r = settle(avatar, { ...pose, dead: true }, 160)
    assert.equal(floorBelow(r.x, r.y, r.z), floor)
    const p = avatar.parts
    const box = bounds([p.torso, p.head, ...p.legs.flatMap((l) => [l.thigh, l.shin, l.boot])])
    assert.ok(box.max.y - floor < 0.6, 'lies flat ' + (box.max.y - floor))
    assert.ok(Math.abs(box.min.y - floor) < 0.05, 'touches the floor ' + (box.min.y - floor))
    const back = bounds([p.torso]).min.y - floor
    assert.ok(back > -0.06 && back < 0.07, 'back rests on the floor ' + back)
    // Next round: up again at once, nothing left over.
    settle(avatar, {}, 1)
    assert.ok(Math.abs(heads(avatar).y - 1.61) < 0.06)
  }
})

test('extreme and hostile poses never produce NaN', () => {
  const avatar = createAvatar()
  for (const pose of [{ pitch: 1.53 }, { pitch: -1.53 }, { yaw: 1e6, vx: 7.5, vz: 7.5 }, { reload: 1 }, { reload: 0.4, ...crouch }, { deadAge: 50, dead: true }]) {
    settle(avatar, pose, 10)
    avatar.group.traverse((o) => assert.ok(o.matrixWorld.elements.every(Number.isFinite), JSON.stringify(pose)))
  }
})

// Anatomy outside every volume is a hit the player sees but doesn't get.
test('drawn body stays close to the hit volumes', () => {
  const poses = {
    standing: [{}, 0.07], crouched: [crouch, 0.1], jumping: [{ ground: false, vy: 3, y: 1 }, 0.14],
    falling: [{ ground: false, vy: -4, y: 1 }, 0.11], tucked: [{ ...crouch, ground: false, y: 1.4, tuck: 0.4 }, 0.1],
    up: [{ pitch: 0.5 }, 0.15], down: [{ pitch: -0.5 }, 0.13],
  }
  for (const [name, [pose, limit]] of Object.entries(poses)) {
    const avatar = createAvatar()
    const r = settle(avatar, pose)
    const list = volumes(r)
    const out = {}
    for (const [part, meshes] of Object.entries({
      head: [avatar.parts.head], torso: [avatar.parts.torso], legs: avatar.parts.legs.flatMap((l) => [l.thigh, l.shin, l.boot]),
    })) {
      let worst = 0, sum = 0, count = 0
      for (const mesh of meshes) {
        const pos = mesh.geometry.attributes.position
        for (let i = 0; i < pos.count; i++) {
          const v = new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).sub(new T.Vector3(r.x, r.y, r.z))
          const d = Math.min(...list.map((b) => Math.hypot(
            Math.max(0, Math.abs(v.x - b.x) - b.w / 2), Math.max(0, b.y - v.y, v.y - b.y - b.h), Math.max(0, Math.abs(v.z - b.z) - b.d / 2),
          )))
          worst = Math.max(worst, d)
          sum += d > 0.03 ? 1 : 0
          count++
        }
      }
      out[part] = [Math.round(worst * 1000) / 10, Math.round((100 * sum) / count)]
      assert.ok(worst < limit, `${name} ${part} ${worst}`)
    }
    if (process.env.REPORT) console.log(name, 'cm outside / % beyond 3 cm', JSON.stringify(out))
  }
})

// Everything below runs on the real movement code: starts, stops and landings.
const keys = (...k) => new Set(k)
function walkthrough(avatar, script, seconds, each) {
  const p = Object.assign(spawn(), { x: -1, y: 0, z: -16, pitch: 0 })
  for (let i = 0; i < seconds * 120; i++) {
    advance(p, script(i / 120))
    avatar.update({ ...base, ...p }, dt, i * dt)
    each(p, i / 120)
  }
  return p
}

test('boots do not skate after stopping, landing or turning on the spot', () => {
  for (const [name, script, from, to] of [
    ['stop', (t) => (t < 0.5 ? keys('KeyW') : keys()), 1, 1.6],
    ['land', (t) => (t < 0.02 ? keys('Space') : keys()), 1.35, 2],
    ['rise', (t) => (t < 0.5 ? keys('KeyC') : keys()), 0.6, 1.2],
  ]) {
    const avatar = createAvatar()
    const last = [null, null]
    let slide = 0
    walkthrough(avatar, script, to, (p, t) => {
      boots(avatar).forEach((boot, k) => {
        const at = boot.getWorldPosition(new T.Vector3())
        const down = at.y < 0.114
        if (t > from && down && last[k]) slide += Math.hypot(at.x - last[k].x, at.z - last[k].z)
        last[k] = down ? at : null
      })
    })
    assert.ok(slide < 0.02, `${name} skates ${slide} m`)
  }
})

test('nothing in the figure jumps between frames through a run, a stop, a jump and a crouch', () => {
  const avatar = createAvatar()
  let last = null, worst = 0
  walkthrough(avatar, (t) => (t < 0.5 ? keys('KeyW') : t < 0.9 ? keys('KeyD') : t < 1.4 ? keys() : t < 1.45 ? keys('Space') : t < 3.2 ? keys() : t < 3.6 ? keys('KeyC') : keys()), 4, (p) => {
    const now = boots(avatar).map((b) => b.getWorldPosition(new T.Vector3()).sub(new T.Vector3(p.x, p.y, p.z)))
    if (last) now.forEach((v, k) => (worst = Math.max(worst, v.distanceTo(last[k]))))
    last = now
  })
  assert.ok(worst / dt < 20, `a boot moved at ${worst / dt} m/s`)
})

test('a hit jerks him without taking the head off its box, and then wears off', () => {
  for (const [x, z] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) for (const skull of [false, true]) {
    const avatar = createAvatar()
    const r = settle(avatar, {})
    const calm = avatar.muzzle(new T.Vector3())
    avatar.hurt(x, z, skull)
    avatar.update(r, dt, 0)
    const at = heads(avatar).sub(new T.Vector3(r.x, r.y, r.z))
    assert.ok(avatar.muzzle(new T.Vector3()).distanceTo(calm) > 0.04, 'visible')
    assert.ok(Math.abs(at.x) < 0.12 && Math.abs(at.y - 1.61) < 0.09 && Math.abs(at.z + 0.21) < 0.12, `${x},${z} ${skull} ` + at.toArray())
    settle(avatar, {}, 60)
    assert.ok(avatar.muzzle(new T.Vector3()).distanceTo(calm) < 0.01)
  }
})

test('he falls away from the shot, onto his back or his face, and drops the rifle', () => {
  // Facing -Z. A round travelling +Z came from in front of him.
  for (const [x, z, faceUp] of [[0, 1, true], [0, -1, false], [1, 0, true], [-1, 0, true]]) for (const skull of [false, true]) {
    const avatar = createAvatar()
    settle(avatar, {})
    avatar.hurt(x, z, skull)
    const r = settle(avatar, { dead: true }, 120)
    const p = avatar.parts
    const spread = bounds([p.torso, p.head, ...boots(avatar)])
    const head = heads(avatar).sub(new T.Vector3(r.x, r.y, r.z)), feet = bounds(boots(avatar)).getCenter(new T.Vector3()).sub(new T.Vector3(r.x, r.y, r.z))
    assert.ok((head.x - feet.x) * x + (head.z - feet.z) * z > 0.3, 'falls with the round')
    const across = Math.abs(x) ? spread.max.z - spread.min.z : spread.max.x - spread.min.x
    assert.ok(across > 1, 'the shooter sees his length ' + across)
    const front = new T.Vector3(1, 0, 0).transformDirection(p.torso.matrixWorld).y
    assert.ok(faceUp ? front > 0.8 : front < -0.8, `${x},${z} front points ${front}`)
    const gun = bounds([p.rifle, p.magazine])
    assert.ok(gun.max.y < 0.2 && gun.min.y > -0.05, 'rifle on the ground ' + gun.min.y + ' ' + gun.max.y)
    settle(avatar, {}, 1)
    assert.ok(avatar.muzzle(new T.Vector3()).y > 1.3, 'rifle back in his hands')
  }
})

test('the same fall at any frame rate', () => {
  const ends = [30, 60, 144].map((rate) => {
    const avatar = createAvatar()
    const r = { ...base, vx: 0, vz: -5 }
    avatar.update(r, 1 / rate, 0)
    avatar.hurt(0.2, 1, false)
    r.dead = true
    for (let i = 0; i <= rate; i++) avatar.update({ ...r, deadAge: i / rate }, 1 / rate, i / rate)
    return heads(avatar)
  })
  for (const end of ends) assert.ok(end.distanceTo(ends[0]) < 0.03)
})

// Shot in every direction while pressed against walls, corners and edges.
test('a body finds room to lie down instead of lying in a wall', () => {
  let bad = 0, count = 0
  const v = new T.Vector3()
  for (const [sx, sz] of [[-2.6, -31], [5, -20], [-8.2, -14], [8, -12], [5, -30], [-12.6, -22.3], [12.6, -19.4], [0, -5]]) {
    for (let a = 0; a < 6.28; a += 0.785) {
      // Run into whatever is that way, as he would in a fight.
      const at = Object.assign(spawn(), { x: sx, y: 0, z: sz, yaw: a + 2 })
      for (let i = 0; i < 180; i++) advance(at, keys('KeyW'))
      const { x, y, z } = at
      const avatar = createAvatar()
      settle(avatar, { x, y, z, yaw: a }, 2)
      avatar.hurt(Math.sin(a), Math.cos(a), false)
      settle(avatar, { x, y, z, yaw: a, dead: true }, 90)
      const p = avatar.parts
      let deep = 0
      for (const mesh of [p.torso, p.head, ...p.legs.flatMap((l) => [l.thigh, l.shin, l.boot])]) {
        const pos = mesh.geometry.attributes.position
        for (let i = 0; i < pos.count; i += 3) {
          v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
          for (const b of blocks) {
            const c = Math.cos(b.angle ?? 0), s = Math.sin(b.angle ?? 0), dx = v.x - b.x, dz = v.z - b.z
            if (v.y < b.y || v.y > height(b, v.z) - 0.1) continue
            deep = Math.max(deep, Math.min(b.w / 2 - Math.abs(dx * c - dz * s), b.d / 2 - Math.abs(dx * s + dz * c)))
          }
        }
      }
      count++
      if (deep > 0.05) bad++
    }
  }
  assert.ok(bad <= count * 0.05, `${bad} of ${count} bodies in a wall`)
})
