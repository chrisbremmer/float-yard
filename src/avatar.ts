import * as T from 'three'
import { jointedActor } from './actor.ts'
import { blocks, height } from './layout.ts'
import type { Rival } from './protocol.ts'

// The opponent, drawn from nothing but a smoothed Rival pose. The head always
// sits in the middle of the Duel's head box, and the rest hangs from it.
// Model space faces +X with +Z on the right hand. Metres and seconds.
const limb = 0.476 // thigh, and shin
const sole = 0.112 // ankle above ground
const strideStep = 1.88 // one running footfall, the cadence main.ts plays
const neck = new T.Vector3(0.15, 0.44, 0)
const skull = new T.Vector3(0.258, 0.6, 0).sub(neck)
const barrel = new T.Vector3(0.957, 0.476, 0.09).sub(neck)
const headForward = 0.21,
  headAbove = 0.01
const { clamp, lerp, smoothstep } = T.MathUtils
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

// Highest surface under a point. Half a step of tolerance keeps feet on ramps.
export function floorBelow(x: number, y: number, z: number) {
  let floor = 0
  for (const b of blocks) {
    const c = Math.cos(b.angle ?? 0),
      s = Math.sin(b.angle ?? 0)
    const dx = x - b.x,
      dz = z - b.z
    if (Math.abs(dx * c - dz * s) > b.w / 2 || Math.abs(dx * s + dz * c) > b.d / 2) continue
    const top = height(b, z)
    if (top <= y + 0.25) floor = Math.max(floor, top)
  }
  return floor
}

function blob() {
  const canvas = new Uint8Array(32 * 32 * 4)
  for (let i = 0; i < 1024; i++) {
    const r = Math.hypot((i % 32) - 15.5, Math.floor(i / 32) - 15.5) / 15.5
    canvas[i * 4 + 3] = 150 * (1 - smoothstep(r, 0.35, 1))
  }
  const map = new T.DataTexture(canvas, 32, 32)
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  const geometry = new T.PlaneGeometry(1.05, 1.05).rotateX(-Math.PI / 2)
  return new T.Mesh(
    geometry,
    new T.MeshBasicMaterial({
      map,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  )
}

export function createAvatar(floor: (x: number, y: number, z: number) => number = floorBelow) {
  const { torso, head, support, grip, rifle, magazine, legs } = jointedActor()
  const group = new T.Group(),
    body = new T.Group(), // turns with aim and topples in death
    trunk = new T.Group(), // hips
    skullJoint = new T.Group(),
    aim = new T.Group(), // shoulders, both arms and the rifle
    stance = new T.Group(), // legs, turned towards travel
    shadow = blob()
  trunk.rotation.order = 'YXZ'
  for (const [joint, parts] of [
    [skullJoint, [head]],
    [aim, [grip, support, rifle, magazine]],
  ] as const) {
    for (const part of parts) {
      part.position.copy(neck).negate()
      joint.add(part)
    }
  }
  // The support arm swings from its own shoulder during a magazine change.
  const shoulder = new T.Vector3(0.121, 0.422, -0.189)
  const palm = new T.Vector3(0.68, 0.43, 0.076).sub(shoulder),
    well = new T.Vector3(0.561, 0.404, 0.09)
  const reachArm = new T.Group()
  reachArm.position.copy(shoulder).sub(neck)
  support.position.copy(shoulder).negate()
  reachArm.add(support)
  aim.add(reachArm)
  trunk.add(torso, skullJoint, aim)
  for (const leg of legs) stance.add(leg.thigh, leg.shin, leg.boot)
  body.add(trunk, stance)
  group.add(body, shadow)

  const hip = new T.Vector3(),
    knee = new T.Vector3(),
    ankle = new T.Vector3(),
    direction = new T.Vector3(),
    offset = new T.Vector3(),
    slope = new T.Vector3(),
    up = new T.Vector3(0, 1, 0)
  let seen = false,
    lastX = 0,
    lastY = 0,
    lastZ = 0,
    legYaw = 0,
    cycle = 0, // two footfalls per turn
    moving = 0, // 0 standing, 1 stepping
    air = 0,
    dip = 0,
    fallSpeed = 0,
    turning = 0,
    deathDuck = 0,
    wasGround = true,
    wasDead = false

  function reset() {
    seen = wasDead = false
    cycle = moving = air = dip = fallSpeed = turning = 0
    wasGround = true
  }

  function link(mesh: T.Mesh, start: T.Vector3, end: T.Vector3) {
    direction.subVectors(end, start)
    mesh.position.copy(start)
    mesh.scale.y = direction.length()
    direction.normalize()
    mesh.rotation.set(Math.asin(clamp(direction.z, -1, 1)), 0, Math.atan2(-direction.x, direction.y), 'ZXY')
  }

  function update(rival: Rival, dt: number, time: number) {
    const facing = rival.yaw + Math.PI / 2 // yaw 0 looks down -Z, the model down +X
    const dx = rival.x - lastX,
      dz = rival.z - lastZ
    const moved = Math.hypot(dx, dz)
    if (!seen || moved > 1.5 || Math.abs(rival.y - lastY) > 2.5 || (wasDead && !rival.dead)) {
      reset()
      seen = true
      legYaw = facing
      wasGround = rival.ground
      air = rival.ground ? 0 : 1
    }
    const travelled = moved > 1.5 ? 0 : moved
    lastX = rival.x
    lastY = rival.y
    lastZ = rival.z
    if (rival.dead && !wasDead) deathDuck = clamp((1.6 - rival.eye) / 0.8, 0, 1)
    wasDead = rival.dead

    const speed = Math.hypot(rival.vx, rival.vz)
    // A dead man stops running, straightens, and topples.
    const topple = rival.dead ? Math.min(1, (rival.deadAge / 0.46) ** 2) : 0
    const k = rival.dead
      ? deathDuck * (1 - Math.min(1, rival.deadAge / 0.3))
      : clamp((1.6 - rival.eye) / 0.8, 0, 1)
    const stepping = rival.ground && !rival.dead && speed > 0.35
    moving += clamp((stepping ? 1 : 0) - moving, -dt * 9, dt * 12)
    const aloft = rival.ground || rival.dead ? 0 : 1
    air += clamp(aloft - air, -dt * 14, dt * 9)
    if (rival.ground && !wasGround) dip = 1
    else dip = Math.max(0, dip - dt / 0.16)
    wasGround = rival.ground

    // Hips face travel, but never further from the rifle than they can twist.
    // Backpedalling keeps them forward and runs the same stride in reverse.
    let twist = 0
    if (stepping) {
      const travel = Math.atan2(-rival.vz, rival.vx)
      twist = wrap(travel - facing)
      if (Math.abs(twist) > 1.75) twist = wrap(twist + Math.PI)
      twist = clamp(twist, -0.95, 0.95)
    }
    const off = wrap(legYaw - facing)
    if (stepping || aloft || rival.dead) {
      const turn = wrap(facing + twist - legYaw)
      legYaw += clamp(turn, -dt * 11, dt * 11)
      turning = 0
    } else if (Math.abs(off) > 0.75 || turning) {
      // Standing still, the boots stay put until the waist runs out, then step.
      turning = Math.abs(off) < 0.03 ? 0 : 1
      legYaw -= clamp(off, -dt * 7, dt * 7)
    }
    legYaw = facing + clamp(wrap(legYaw - facing), -1.05, 1.05)

    // Walking and crouching take shorter steps. A running step matches the sound.
    const run = smoothstep(speed, 2.7, 3.3) * (1 - k)
    const footfall = lerp(lerp(0.92, 0.66, k), strideStep, run)
    const plant = lerp(lerp(0.74, 0.5, k), 0.8, run) // ground covered while one boot is down
    if (rival.ground) cycle += travelled / (2 * footfall)
    else cycle = 0

    group.position.set(rival.x, rival.y, rival.z)
    body.rotation.set(0, facing, 0)
    body.position.set(0, 0, 0)

    // Kicks are drawn on top of the solved pose, so they never move the hips.
    const kick = rival.dead ? 0 : Math.max(0, 1 - rival.shotAge / 0.11) ** 2
    const pitch = rival.dead ? 0 : clamp(rival.pitch, -1.35, 1.35)
    const lean = lerp(0.079, -0.36, k) + pitch * (pitch < 0 ? 0.32 : 0.12) - 0.1 * run * Math.cos(twistOf(rival, facing))
    const lift = pitch - lean
    trunk.rotation.set(0, 0, lean)
    skullJoint.position.copy(neck)
    skullJoint.rotation.set(0, 0, lift * 0.75)
    aim.position.copy(neck)
    aim.rotation.set(0, 0, lift)
    // Find the hips which put the head exactly on the authoritative head box.
    const headTurn = lift * 0.75
    const ox = neck.x + skull.x * Math.cos(headTurn) - skull.y * Math.sin(headTurn)
    const oy = neck.y + skull.x * Math.sin(headTurn) + skull.y * Math.cos(headTurn)
    const eye = lerp(1.6, 0.8, k)
    const bob = moving * run * 0.018 * Math.cos(cycle * Math.PI * 4)
    trunk.position.set(
      headForward - (ox * Math.cos(lean) - oy * Math.sin(lean)),
      Math.min(1.045, eye + headAbove - (ox * Math.sin(lean) + oy * Math.cos(lean))) + bob - 0.03 * dip * (1 - k),
      0,
    )
    trunk.position.y += rival.dead ? 0 : 0.003 * Math.sin(time * 3.1)
    aim.position.x -= 0.035 * kick
    aim.rotation.z += 0.045 * kick
    skullJoint.position.x -= 0.012 * kick
    reload(rival.dead ? -1 : rival.reload)

    // Legs live in a frame turned towards travel, about the body's centre line.
    const legTurn = legYaw - facing
    stance.rotation.y = legTurn
    const cosTurn = Math.cos(legTurn),
      sinTurn = Math.sin(legTurn)
    // Direction of travel in that frame, so a planted boot holds still in the world.
    const along = Math.atan2(-rival.vz, rival.vx) - legYaw
    const goX = Math.cos(along),
      goZ = -Math.sin(along)
    for (const { side, thigh, shin, boot } of legs) {
      hip.set(
        trunk.position.x * cosTurn,
        trunk.position.y,
        trunk.position.x * sinTurn + side * 0.095,
      )
      // Standing and crouching rest: left boot leads, as with a rifle.
      let x = lerp(-side * 0.13, -side * 0.17 + 0.02, k),
        y = sole,
        z = side * lerp(0.15, 0.16, k),
        toe = 0
      if (moving > 0) {
        const u = (((cycle + (side > 0 ? 0.5 : 0)) % 1) + 1) % 1
        const contact = plant / (2 * footfall)
        let reach: number,
          raise = 0,
          tip = 0
        if (u < contact) reach = 0.5 - u / contact
        else {
          const v = (u - contact) / (1 - contact)
          reach = -0.5 + smoothstep(v, 0.04, 0.96)
          raise = Math.sin(Math.PI * v ** 0.82) * lerp(lerp(0.12, 0.09, k), 0.33, run)
          tip = Math.sin(Math.PI * v) * lerp(0.25, 0.85, run) * (goX < -0.3 ? -0.25 : 1) * (1 - v)
        }
        x = lerp(x, goX * reach * plant + lerp(0, 0.03, k), moving)
        z = lerp(z, side * 0.115 + goZ * reach * plant, moving)
        y += raise * moving
        toe -= tip * moving
      } else if (turning) y += 0.05 * Math.max(0, Math.sin(time * 26 + (side > 0 ? Math.PI : 0)))
      if (air > 0) {
        // One knee leads on the way up. Reach for the ground on the way down.
        const falling = smoothstep(-rival.vy, -1.5, 4)
        x = lerp(x, lerp(lerp(-side * 0.19 - 0.05, -side * 0.12 + 0.06, falling), 0.1 - side * 0.05, k), air)
        y = lerp(y, sole + lerp(lerp(0.13 - side * 0.05, 0.02, falling), 0.06 - side * 0.02, k), air)
        z = lerp(z, side * 0.11, air)
        toe = lerp(toe, lerp(lerp(-0.6, -0.2, falling), -0.25, k), air)
      }
      if (rival.dead) {
        const slack = Math.min(1, rival.deadAge / 0.3)
        x = lerp(x, side > 0 ? 0.1 : 0.0, slack)
        z = lerp(z, side * 0.17, slack)
        y = lerp(y, side > 0 ? 0.1 : 0.06, slack)
      }
      ankle.set(x, y, z)
      // Lift the heel instead of stretching a leg past its bones.
      const reachable = limb * 2 - 0.004
      const flat = Math.hypot(ankle.x - hip.x, ankle.z - hip.z)
      const lowest = hip.y - Math.sqrt(Math.max(0, reachable ** 2 - Math.min(flat, reachable) ** 2))
      if (ankle.y < lowest) {
        toe -= Math.min(0.7, (lowest - ankle.y) * 5)
        ankle.y = lowest
      }
      const span = Math.max(0.05, hip.distanceTo(ankle))
      const bend = Math.sqrt(Math.max(0, limb ** 2 - span ** 2 / 4))
      // Knees point forward, square to the line from hip to ankle.
      direction.subVectors(ankle, hip).divideScalar(span)
      offset.set(1, 0.15, side * 0.12)
      offset.addScaledVector(direction, -offset.dot(direction)).normalize()
      knee.lerpVectors(hip, ankle, 0.5).addScaledVector(offset, bend)
      link(thigh, hip, knee)
      link(shin, knee, ankle)
      boot.position.copy(ankle)
      boot.rotation.set(0, -side * 0.12, toe)
    }

    // Tip over the heels onto the back, dropping to whatever is below.
    let ground = floor(rival.x, rival.y, rival.z)
    if (rival.dead) {
      fallSpeed += dt * 10
      const drop = Math.min(rival.y - ground, 5 * rival.deadAge ** 2)
      body.rotation.order = 'YXZ'
      body.rotation.set(0.1 * topple, facing + 0.24 * topple, (Math.PI / 2) * topple)
      // Pivot about the middle, so a man shot on a pillar stays on the pillar.
      body.position.set(0.82 * topple * Math.cos(facing), -drop + 0.115 * topple, -0.82 * topple * Math.sin(facing))
      skullJoint.rotation.z = 0.12 * topple
      skullJoint.rotation.x = 0.4 * topple
      aim.rotation.z = -1.15 * topple
      aim.rotation.y = 0.25 * topple
    }
    ground = floor(rival.x, rival.y + 0.05, rival.z)
    const above = Math.max(0, rival.y + body.position.y * (rival.dead ? 1 : 0) - ground)
    const e = 0.12
    slope.set(
      floor(rival.x - e, ground + 0.05, rival.z) - floor(rival.x + e, ground + 0.05, rival.z),
      2 * e,
      floor(rival.x, ground + 0.05, rival.z - e) - floor(rival.x, ground + 0.05, rival.z + e),
    )
    // Off a ledge the difference is a cliff, not a slope.
    if (Math.abs(slope.x) > 0.3 || Math.abs(slope.z) > 0.3) slope.set(0, 1, 0)
    shadow.quaternion.setFromUnitVectors(up, slope.normalize())
    shadow.position.set(0, ground - rival.y + 0.012, 0)
    shadow.scale.setScalar(Math.max(0.35, 1 - above * 0.13) * (1 + 0.35 * topple))
    ;(shadow.material as T.MeshBasicMaterial).opacity = Math.max(0.25, 1 - above * 0.2) * (1 - 0.45 * topple)
    group.updateMatrixWorld(true)
  }

  function twistOf(rival: Rival, facing: number) {
    return Math.atan2(-rival.vz, rival.vx) - facing
  }

  // Same 2.3 second timetable as the first-person rifle: out, in, then the bolt.
  function reload(fraction: number) {
    const t = Math.max(0, fraction) * 2.3
    const window = (a: number, b: number, c: number, d: number) => smoothstep(t, a, b) - smoothstep(t, c, d)
    const tilt = window(0.05, 0.4, 1.9, 2.25),
      fetch = window(0.4, 0.8, 0.95, 1.32),
      rack = window(1.5, 1.72, 1.9, 2.15)
    aim.rotation.x = 0.42 * tilt
    aim.rotation.z += 0.2 * tilt - 0.04 * window(1.3, 1.36, 1.36, 1.5)
    reachArm.rotation.set(0, -0.2 * tilt - 0.25 * fetch + 0.1 * rack, -0.16 * tilt - 0.95 * fetch + 0.2 * rack, 'YXZ')
    // From the well until it is seated again, the magazine rides in the glove.
    const held = smoothstep(t, 0.4, 0.52) - smoothstep(t, 1.24, 1.32)
    offset.copy(palm).applyQuaternion(reachArm.quaternion).add(reachArm.position).sub(well)
    magazine.position.copy(neck).negate()
    magazine.position.lerp(offset, held)
    magazine.visible = t < 0.82 || t > 0.96
  }

  function muzzle(out: T.Vector3) {
    return aim.localToWorld(out.copy(barrel))
  }
  return { group, update, muzzle, reset, parts: { torso, head, support, grip, rifle, magazine, legs } }
}
