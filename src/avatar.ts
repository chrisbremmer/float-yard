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
const gunHome = new T.Vector3(0.6, 0.475, 0.09) // the rifle's balance point, about which it tumbles
const lit = 1.15 // he usually faces you, and the front is the darkest side of the baked shading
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

// Something too tall to lie on, at any height a body would fill.
function solid(x: number, y: number, z: number) {
  for (const b of blocks) {
    if (b.y > y + 0.35 || b.y + b.h < y + 0.2) continue
    const c = Math.cos(b.angle ?? 0),
      s = Math.sin(b.angle ?? 0)
    const dx = x - b.x,
      dz = z - b.z
    if (Math.abs(dx * c - dz * s) > b.w / 2 || Math.abs(dx * s + dz * c) > b.d / 2) continue
    if (height(b, z) > y + 0.2) return true
  }
  return false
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

type Leg = { side: number; x: number; z: number; y: number; yaw: number; fromX: number; fromZ: number; fromY: number; t: number }

export function createAvatar(floor: (x: number, y: number, z: number) => number = floorBelow) {
  const { torso, head, support, grip, rifle, magazine, legs } = jointedActor()
  const cloth = torso.material as T.MeshBasicMaterial // shared by the whole figure
  const group = new T.Group(),
    body = new T.Group(), // turns with aim
    trunk = new T.Group(), // hips
    skullJoint = new T.Group(),
    aim = new T.Group(), // shoulders, both arms and the rifle
    gun = new T.Group(),
    stance = new T.Group(), // legs, turned towards travel
    shadow = blob()
  trunk.rotation.order = 'YXZ'
  head.position.copy(neck).negate()
  skullJoint.add(head)
  // Each arm swings from its own shoulder, for a magazine change or a fall.
  const shoulder = new T.Vector3(0.121, 0.422, -0.189)
  const palm = new T.Vector3(0.68, 0.43, 0.076).sub(shoulder),
    well = new T.Vector3(0.561, 0.404, 0.09)
  const reachArm = new T.Group(),
    gripArm = new T.Group()
  reachArm.position.copy(shoulder).sub(neck)
  support.position.copy(shoulder).negate()
  reachArm.add(support)
  shoulder.z *= -1
  gripArm.position.copy(shoulder).sub(neck)
  grip.position.copy(shoulder).negate()
  gripArm.add(grip)
  shoulder.z *= -1
  rifle.position.copy(gunHome).negate()
  gun.add(rifle, magazine)
  aim.add(reachArm, gripArm, gun)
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
  // Where each boot is in the world, and the step it is taking, if any.
  const feet: Leg[] = legs.map(({ side }) => ({ side, x: 0, z: 0, y: 0, yaw: 0, fromX: 0, fromZ: 0, fromY: 0, t: 1 }))
  // The last bullet: direction of flight as a yaw, and how long ago.
  const wound = { yaw: 0, head: false, age: 9 }
  // One fall, planned when it starts. Yaws point along model +X.
  const fall = {
    fromX: 0, y: 0, fromZ: 0, vy: 0, toX: 0, toZ: 0, ground: 0, time: 0, // the body's path
    from: 0, axis: 0, shift: 0, tilt: 0, // facing at death, then how it comes to lie
    back: true, head: false, hipX: 0, hipY: 0, hipZ: 0, lean: 0, low: 0, side: 1,
    tuckLeft: false, tuckRight: false, // no room to fling that arm out
  }
  const gunFrom = new T.Vector3(),
    gunTo = new T.Vector3(),
    gunTurn = new T.Quaternion(),
    gunRest = new T.Quaternion()
  let seen = false,
    lastX = 0,
    lastY = 0,
    lastZ = 0,
    lastVy = 0,
    paceX = 0, // velocity as the legs see it, without the jolt of walls and packets
    paceZ = 0,
    legYaw = 0,
    cycle = 0, // two footfalls per turn
    moving = 0, // 0 standing, 1 stepping
    air = 0,
    jolt = 0, // strength of the last landing
    landed = 9, // seconds since it
    roll = 0,
    turning = false,
    wasGround = true,
    wasDead = false

  function reset() {
    seen = wasDead = turning = false
    cycle = moving = air = jolt = roll = 0
    landed = wound.age = 9
    wasGround = true
    aim.add(gun)
    gun.position.copy(gunHome).sub(neck)
    gun.quaternion.identity()
    gripArm.rotation.set(0, 0, 0)
    skullJoint.rotation.order = 'XYZ'
    cloth.color.setScalar(lit)
  }
  reset()

  // A round struck. (x, z) is its direction of flight. Makes the body jerk,
  // and decides which way it falls if that was the end.
  function hurt(x: number, z: number, skull: boolean) {
    if (!(Math.hypot(x, z) > 1e-6)) return
    wound.yaw = Math.atan2(-z, x)
    wound.head = skull
    wound.age = 0
  }

  function link(mesh: T.Mesh, start: T.Vector3, end: T.Vector3) {
    direction.subVectors(end, start)
    mesh.position.copy(start)
    mesh.scale.y = direction.length()
    direction.normalize()
    mesh.rotation.set(Math.asin(clamp(direction.z, -1, 1)), 0, Math.atan2(-direction.x, direction.y), 'ZXY')
  }

  // Solve one leg in the stance frame. `bow` tips the knee up or down.
  function pose(i: number, bow: number, toe: number, yaw: number, stretch: number) {
    const { side, thigh, shin, boot } = legs[i]
    let bone = limb
    const flat = Math.hypot(ankle.x - hip.x, ankle.z - hip.z)
    const need = Math.hypot(flat, hip.y - ankle.y) / 2 + 0.002
    if (need > bone) bone = Math.min(need, limb * stretch)
    // Lift the heel instead of stretching a leg past its bones.
    const reachable = bone * 2 - 0.004
    const lowest = hip.y - Math.sqrt(Math.max(0, reachable ** 2 - Math.min(flat, reachable) ** 2))
    if (ankle.y < lowest) {
      toe -= Math.min(0.7, (lowest - ankle.y) * 5)
      ankle.y = lowest
    }
    direction.subVectors(ankle, hip)
    const span = clamp(direction.length(), 0.05, reachable)
    direction.normalize()
    ankle.copy(hip).addScaledVector(direction, span)
    // Knees point forward, square to the line from hip to ankle.
    offset.set(1, bow, side * 0.12)
    offset.addScaledVector(direction, -offset.dot(direction)).normalize()
    knee.lerpVectors(hip, ankle, 0.5).addScaledVector(offset, Math.sqrt(Math.max(0, bone ** 2 - span ** 2 / 4)))
    if (wasDead) knee.y = Math.max(knee.y, fall.low + 0.09)
    link(thigh, hip, knee)
    link(shin, knee, ankle)
    boot.position.copy(ankle)
    boot.rotation.set(0, yaw - side * 0.12, toe, 'YXZ')
  }

  function update(rival: Rival, dt: number, time: number) {
    const facing = rival.yaw + Math.PI / 2 // yaw 0 looks down -Z, the model down +X
    const dx = rival.x - lastX,
      dz = rival.z - lastZ
    const moved = Math.hypot(dx, dz)
    const jumped = !rival.dead && (moved > 1.5 || Math.abs(rival.y - lastY) > 2.5)
    let fresh = false
    if (!seen || jumped || (wasDead && !rival.dead)) {
      reset()
      seen = fresh = true
      legYaw = facing
      wasGround = rival.ground
      air = rival.ground ? 0 : 1
    }
    lastX = rival.x
    lastY = rival.y
    lastZ = rival.z
    wound.age += dt
    landed += dt
    if (rival.dead) {
      if (!wasDead) die(rival, facing, fresh)
      wasDead = true
      collapse(rival.deadAge)
      shade(group.position.x, group.position.y, group.position.z, smoothstep(rival.deadAge, 0.1, Math.max(0.5, fall.time)))
      group.updateMatrixWorld(true)
      return
    }

    const adapt = fresh ? 1 : 1 - Math.exp(-dt * 22)
    paceX += (rival.vx - paceX) * adapt
    paceZ += (rival.vz - paceZ) * adapt
    const speed = Math.hypot(rival.vx, rival.vz)
    const k = clamp((1.6 - rival.eye) / 0.8, 0, 1)
    const stepping = rival.ground && speed > 0.35
    if (rival.ground && !wasGround) {
      landed = 0
      jolt = clamp(-lastVy / 6.5, 0.25, 1)
    }
    wasGround = rival.ground
    lastVy = rival.vy
    const sink = jolt * (landed < 0.05 ? landed / 0.05 : 1 - smoothstep(landed, 0.05, 0.34))
    air += clamp((rival.ground ? 0 : 1) - air, -dt * 16, dt * 9)

    // Hips face travel, but never further from the rifle than they can twist.
    // Backpedalling keeps them forward and runs the same stride in reverse.
    const travel = Math.atan2(-paceZ, paceX)
    let twist = 0
    if (stepping) {
      twist = wrap(travel - facing)
      if (Math.abs(twist) > 1.75) twist = wrap(twist + Math.PI)
      twist = clamp(twist, -0.95, 0.95)
    }
    const off = wrap(legYaw - facing)
    if (stepping || !rival.ground) {
      legYaw += clamp(wrap(facing + twist - legYaw), -dt * 11, dt * 11)
      turning = false
    } else if (Math.abs(off) > 0.7 || turning) {
      // Standing still, the boots stay put until the waist runs out, then step.
      turning = Math.abs(off) > 0.03
      legYaw -= clamp(off, -dt * 7, dt * 7)
    }
    legYaw = facing + clamp(wrap(legYaw - facing), -1.05, 1.05)

    // Walking and crouching take shorter steps. A running step matches the sound.
    const run = smoothstep(Math.hypot(paceX, paceZ), 2.5, 3.5) * (1 - k)
    const footfall = lerp(lerp(0.92, 0.66, k), strideStep, run)
    const plant = lerp(lerp(0.74, 0.5, k), 0.92, run) // ground covered while one boot is down
    const contact = plant / (2 * footfall)
    if (stepping) {
      // Set off with one boot under the body and the other already swinging.
      if (!moving && !air) cycle = contact / 2
      moving = Math.min(1, moving + dt * 9)
      cycle += (moved > 1.5 ? 0 : moved) / (2 * footfall)
    } else {
      moving = 0
      if (!rival.ground) cycle = 0
    }

    group.position.set(rival.x, rival.y, rival.z)
    body.rotation.set(0, facing, 0)
    body.position.set(0, 0, 0)

    // Kicks and jerks are drawn on top of the solved pose, so they never move the hips.
    const kick = Math.max(0, 1 - rival.shotAge / 0.11) ** 2
    const pain = Math.max(0, 1 - wound.age / 0.28) ** 2
    const blow = wound.yaw - facing
    const pitch = clamp(rival.pitch, -1.35, 1.35)
    const ahead = Math.cos(travel - facing) * run,
      across = -Math.sin(travel - facing) * run // towards the right hand
    const lean = lerp(0.079, -0.33, k) + pitch * (pitch < 0 ? 0.23 : 0.12) - 0.1 * ahead
    const lift = pitch - lean
    roll += clamp(0.075 * across * +rival.ground - roll, -dt * 0.9, dt * 0.9)
    trunk.rotation.set(roll, 0, lean)
    skullJoint.position.copy(neck)
    skullJoint.rotation.set(-roll, 0, lift * 0.75 - 0.1 * sink)
    aim.position.copy(neck)
    aim.rotation.set(0, 0, lift - 0.13 * sink)
    // Find the hips which put the head exactly on the authoritative head box.
    const headTurn = lift * 0.75
    const ox = neck.x + skull.x * Math.cos(headTurn) - skull.y * Math.sin(headTurn)
    const oy = neck.y + skull.x * Math.sin(headTurn) + skull.y * Math.cos(headTurn)
    const eye = lerp(1.6, 0.8, k)
    const bob = moving * run * 0.018 * Math.cos(cycle * Math.PI * 4)
    trunk.position.set(
      headForward - (ox * Math.cos(lean) - oy * Math.sin(lean)),
      Math.min(1.045, eye + headAbove - (ox * Math.sin(lean) + oy * Math.cos(lean))) + bob - 0.075 * sink * (1 - k),
      -Math.sin(roll) * oy,
    )
    trunk.position.y += 0.003 * Math.sin(time * 3.1)
    aim.position.x -= 0.045 * kick
    aim.rotation.z += 0.06 * kick
    skullJoint.position.x -= 0.014 * kick
    // The struck side gives way, the rifle comes off line and the head rocks.
    trunk.rotation.y = 0.24 * pain * (Math.sin(blow) > 0.3 ? -1 : 1)
    trunk.rotation.z -= (wound.head ? 0.03 : 0.07) * pain * Math.cos(blow)
    aim.rotation.z += (wound.head ? 0.18 : -0.26) * pain
    skullJoint.rotation.z -= (wound.head ? 0.5 : 0.16) * pain * Math.cos(blow)
    skullJoint.rotation.x -= (wound.head ? 0.5 : 0.12) * pain * Math.sin(blow)
    reload(rival.reload)

    // Legs live in a frame turned towards travel, about the body's centre line.
    const legTurn = legYaw - facing
    stance.rotation.y = legTurn
    const cosTurn = Math.cos(legTurn),
      sinTurn = Math.sin(legTurn),
      cosLeg = Math.cos(legYaw),
      sinLeg = Math.sin(legYaw)
    // Direction of travel in that frame, so a planted boot holds still in the world.
    const goX = Math.cos(travel - legYaw),
      goZ = -Math.sin(travel - legYaw)
    for (let i = 0; i < 2; i++) {
      const foot = feet[i],
        other = feet[1 - i],
        { side } = foot
      // Standing and crouching rest: left boot leads, as with a rifle.
      const restX = lerp(-0.055 - side * 0.085, -0.04 - side * 0.09, k),
        restZ = side * lerp(0.14, 0.145, k)
      const homeX = rival.x + restX * cosLeg + restZ * sinLeg,
        homeZ = rival.z - restX * sinLeg + restZ * cosLeg
      let toe = 0
      if (fresh || air > 0) {
        // Airborne boots belong to the body. They come down where it does.
        const settle = fresh ? 1 : 1 - Math.exp(-dt * 16)
        foot.x = lerp(foot.x + dx, homeX, settle)
        foot.z = lerp(foot.z + dz, homeZ, settle)
        foot.yaw += wrap(legYaw - foot.yaw) * settle
        foot.y *= 1 - settle
        foot.t = 1
      }
      if (!moving && rival.ground) {
        // Boots stay where they were put, and step when the body has left them.
        if (foot.t >= 1 && (foot.y > 0.01 || (other.t >= 1 && (Math.hypot(homeX - foot.x, homeZ - foot.z) > 0.1 || Math.abs(wrap(legYaw - foot.yaw)) > 0.5)))) {
          foot.t = 0
          foot.fromX = foot.x
          foot.fromZ = foot.z
          foot.fromY = foot.y
        }
        if (foot.t < 1) {
          foot.t = Math.min(1, foot.t + dt / 0.17)
          const s = smoothstep(foot.t, 0, 1)
          foot.x = lerp(foot.fromX, homeX, s)
          foot.z = lerp(foot.fromZ, homeZ, s)
          foot.y = foot.fromY * (1 - s) + 0.06 * Math.sin(Math.PI * foot.t)
          foot.yaw += wrap(legYaw - foot.yaw) * s
        }
      } else if (moving) {
        const u = (((cycle + (side > 0 ? 0.5 : 0)) % 1) + 1) % 1
        let reach: number,
          raise = 0,
          tip = 0
        if (u < contact) reach = 0.5 - u / contact
        else {
          const v = (u - contact) / (1 - contact)
          reach = -0.5 + smoothstep(v, 0.04, 0.96)
          raise = Math.sin(Math.PI * v ** 0.66) * lerp(lerp(0.12, 0.09, k), 0.33, run)
          tip = Math.sin(Math.PI * v) * lerp(0.25, 0.85, run) * (goX < -0.3 ? -0.25 : 1) * (1 - v)
        }
        const x = goX * reach * plant - 0.03,
          z = side * 0.115 + goZ * reach * plant
        // Ease out of the standing pose, then hold exactly to the stride.
        const blend = moving < 1 ? 1 - (1 - moving) ** 2 : 1
        foot.x = lerp(foot.x, rival.x + x * cosLeg + z * sinLeg, blend)
        foot.z = lerp(foot.z, rival.z - x * sinLeg + z * cosLeg, blend)
        foot.y = lerp(foot.y, raise, blend)
        foot.yaw += wrap(legYaw - foot.yaw) * blend
        foot.t = 1
        toe -= tip * moving
      }
      const wx = foot.x - rival.x,
        wz = foot.z - rival.z
      // A man on a ramp stands on the ramp, not on the level of its uphill edge.
      const under = rival.ground ? clamp(floor(foot.x, rival.y, foot.z) - rival.y, -0.2, 0.18) : 0
      ankle.set(wx * cosLeg - wz * sinLeg, sole + foot.y + under, wx * sinLeg + wz * cosLeg)
      let yaw = wrap(foot.yaw - legYaw)
      if (air > 0) {
        // One knee leads on the way up. Reach for the ground on the way down.
        const falling = smoothstep(-rival.vy, -2.5, 4)
        const drift = 0.018 * Math.sin(time * 5 + side)
        ankle.x = lerp(ankle.x, lerp(lerp(-0.075 - side * 0.085, -0.035 - side * 0.085, falling), -0.03 - side * 0.05, k) + drift * (1 - k), air)
        ankle.y = lerp(ankle.y, sole + lerp(lerp(0.13 - side * 0.05, 0.02, falling), 0.06 - side * 0.02, k), air)
        ankle.z = lerp(ankle.z, side * 0.11, air)
        toe = lerp(toe, lerp(lerp(-0.6, -0.2, falling), -0.25, k), air)
        yaw *= 1 - air
      }
      hip.set(
        trunk.position.x * cosTurn - trunk.position.z * sinTurn,
        trunk.position.y,
        trunk.position.x * sinTurn + trunk.position.z * cosTurn + side * 0.095,
      )
      pose(i, 0.15, toe, yaw, under < -0.02 ? 1.1 : 1)
    }
    shade(rival.x, rival.y, rival.z, 0)
    group.updateMatrixWorld(true)
  }

  // How far a body could stretch from the resting place before a wall or a drop.
  function room(yaw: number) {
    const x = Math.cos(yaw),
      z = -Math.sin(yaw)
    let level = fall.ground
    for (let d = 0.1; d <= 1.8; d += 0.1) {
      const px = fall.toX + x * d,
        pz = fall.toZ + z * d
      for (const w of [-0.2, 0, 0.2]) if (solid(px + z * w, level, pz - x * w)) return d - 0.1
      const next = floor(px, level, pz)
      if (level - next > 0.3) return d - 0.1
      level = next
    }
    return 1.8
  }

  function die(rival: Rival, facing: number, late: boolean) {
    const speed = Math.hypot(rival.vx, rival.vz)
    fall.from = facing
    fall.fromX = rival.x
    fall.y = rival.y
    fall.fromZ = rival.z
    fall.vy = rival.ground || late ? 0 : rival.vy
    fall.ground = floor(rival.x, rival.y, rival.z)
    fall.head = wound.age < 1 && wound.head
    // Nobody told us about a bullet: go with the momentum, or over backwards.
    const push = wound.age < 1 ? wound.yaw : speed > 2 ? Math.atan2(-rival.vz, rival.vx) : facing + Math.PI
    const drop = Math.max(0, rival.y - fall.ground)
    fall.time = rival.ground ? 0 : (fall.vy + Math.sqrt(fall.vy ** 2 + 20 * drop)) / 10
    // Momentum carries him on, as far as there is floor to slide over.
    fall.toX = rival.x
    fall.toZ = rival.z
    if (speed > 0.5 && !late) {
      const travel = Math.atan2(-rival.vz, rival.vx)
      const far = Math.min(rival.ground ? 0.75 : 1.5, speed * Math.max(0.12, fall.time))
      const free = Math.max(0, Math.min(far, room(travel) - 0.3))
      fall.toX += Math.cos(travel) * free
      fall.toZ -= Math.sin(travel) * free
      fall.ground = floor(fall.toX, fall.ground, fall.toZ)
    }
    const bent = wrap(push - facing)
    fall.back = Math.abs(bent) > 1.4
    fall.side = Math.abs(Math.sin(bent)) > 0.15 ? Math.sign(Math.sin(bent)) : Math.sin(rival.x * 9 + rival.z * 7) < 0 ? -1 : 1
    // Away from the shot, but across his line of sight: end on, a body is only
    // a lump. Take the first direction with floor enough to lie on.
    let best = -9
    for (const [i, turn] of [0.95, -0.95, 0.6, -0.6, 1.35, -1.35, 0, 1.8, -1.8, 2.3, -2.3, Math.PI].entries()) {
      const axis = push + turn * fall.side
      const front = room(axis),
        rear = room(axis + Math.PI)
      const fit = Math.min(1.95, front + rear)
      const score = fit * 4 - i * 0.12
      if (score <= best) continue
      best = score
      fall.axis = axis
      const keen = fall.head ? 0.2 : 0.45
      fall.shift = fit < 1.95 ? (front - rear) / 2 : clamp(keen, 0.95 - rear, front - 0.95)
      if (fit >= 1.95) break // the rest are only less natural
    }
    const c = Math.cos(fall.axis),
      s = -Math.sin(fall.axis)
    const high = floor(fall.toX + c * (fall.shift + 0.85), fall.ground + 0.2, fall.toZ + s * (fall.shift + 0.85)),
      low = floor(fall.toX + c * (fall.shift - 0.85), fall.ground + 0.2, fall.toZ + s * (fall.shift - 0.85))
    fall.tilt = Math.abs(high - low) < 1 ? Math.atan2(high - low, 1.7) : 0
    // Start from the pose he was in.
    if (late) for (const foot of feet) {
      foot.x = rival.x
      foot.z = rival.z + foot.side * 0.14
    }
    for (const foot of feet) {
      foot.fromX = foot.x - rival.x
      foot.fromZ = foot.z - rival.z
      foot.fromY = foot.y
    }
    fall.lean = late ? 0 : trunk.rotation.z
    const tx = late ? 0 : trunk.position.x,
      tz = late ? 0 : trunk.position.z
    fall.hipY = late ? 1 : trunk.position.y
    fall.hipX = tx * Math.cos(facing) + tz * Math.sin(facing)
    fall.hipZ = -tx * Math.sin(facing) + tz * Math.cos(facing)
    // The rifle leaves his hands and lands flat beside him.
    group.position.set(rival.x, rival.y, rival.z)
    if (late) {
      body.rotation.set(0, facing, 0)
      trunk.position.set(0, 1, 0)
    }
    group.updateMatrixWorld(true)
    group.attach(gun)
    magazine.visible = true
    magazine.position.copy(rifle.position)
    gunFrom.copy(gun.position)
    gunTurn.copy(gun.quaternion)
    // Room beside him, `wide` to his right, between two points along the body.
    const beside = (wide: number, from: number, to: number) => {
      for (let d = from; d <= to; d += 0.15) {
        const px = fall.toX + c * (fall.shift + d) - s * wide,
          pz = fall.toZ + s * (fall.shift + d) + c * wide
        if (solid(px, fall.ground + Math.tan(fall.tilt) * (fall.shift + d), pz)) return false
      }
      return true
    }
    // Lying on his back, his right hand is on the other side.
    const right = fall.back ? -1 : 1
    fall.tuckLeft = !beside(-0.65 * right, 0.35, 0.85)
    fall.tuckRight = !beside(0.65 * right, 0.35, 0.85)
    const hand = beside(0.75, -0.4, 0.6) ? 1 : beside(-0.75, -0.4, 0.6) ? -1 : 0
    gunTo.set(c * (fall.shift + 0.1) - s * 0.6 * hand, 0.04, s * (fall.shift + 0.1) + c * 0.6 * hand)
    gunTo.y += floor(fall.toX + gunTo.x, fall.ground + 0.2, fall.toZ + gunTo.z) - fall.ground
    // Walled in, or over an edge, it stays on top of him.
    if (!hand || gunTo.y < -0.3) gunTo.set(c * fall.shift, 0.36, s * fall.shift)
    gunRest.setFromEuler(new T.Euler(Math.PI / 2, fall.axis + 0.5 * hand, fall.tilt, 'YXZ'))
  }

  function swing(arm: T.Group, x: number, y: number, z: number, amount: number) {
    arm.rotation.set(x * amount, y * amount, z * amount, 'YXZ')
  }

  // Knees give, the hips come down, and the trunk follows onto back or front.
  function collapse(deadAge: number) {
    const { back, axis, shift, tilt } = fall
    // From a height, spread the same motion over the drop.
    const age = deadAge * Math.min(1, 0.5 / Math.max(0.5, fall.time))
    const slide = 1 - (1 - clamp(deadAge / Math.max(0.55, fall.time), 0, 1)) ** 2
    const y = Math.max(fall.ground, fall.y + fall.vy * deadAge - 5 * deadAge ** 2)
    group.position.set(
      lerp(fall.fromX, fall.toX, slide),
      fall.ground > fall.y ? lerp(fall.y, fall.ground, slide) : y,
      lerp(fall.fromZ, fall.toZ, slide),
    )

    const ramp = (from: number, to: number, power: number) => clamp((age - from) / (to - from), 0, 1) ** power
    const tip = fall.head ? ramp(0.08, 0.5, 1.7) : back ? ramp(0, 0.48, 1.4) : ramp(0.04, 0.5, 1.7)
    const sag = fall.head ? ramp(0, 0.42, 1.35) : back ? ramp(0, 0.5, 1.8) : ramp(0, 0.5, 1.5)
    const slack = smoothstep(age, 0.02, 0.42)
    const thud = Math.sin(Math.PI * clamp((age - 0.5) / 0.17, 0, 1)) // it bounces once

    // Turn while falling so that the back or the chest meets the floor.
    const lie = back ? axis + Math.PI : axis
    const yaw = fall.from + wrap(lie - fall.from) * smoothstep(age, 0, 0.42)
    body.rotation.set(0, yaw, 0)
    stance.rotation.y = 0
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    const reach = shift + 0.12
    const hx = lerp(fall.hipX, Math.cos(axis) * reach, sag),
      hz = lerp(fall.hipZ, -Math.sin(axis) * reach, sag)
    const slopeAt = (along: number) => Math.tan(tilt) * along * tip
    const level = slopeAt(reach)
    trunk.position.set(hx * c - hz * s, lerp(fall.hipY, (back ? 0.145 : 0.26) + level, sag) + 0.045 * thud, hx * s + hz * c)
    trunk.rotation.set(
      0.1 * fall.side * tip,
      0,
      lerp(fall.lean, back ? Math.PI / 2 - tilt : tilt - Math.PI / 2, tip) + (back ? -0.05 : 0.05) * thud,
    )
    aim.position.copy(neck)
    aim.rotation.set(0, 0, aim.rotation.z * (1 - slack))
    skullJoint.position.copy(neck)
    // A head shot snaps the head first. Everything else follows it down.
    const snap = fall.head ? Math.sin(Math.PI * clamp(age / 0.3, 0, 1)) * (back ? 0.7 : -0.7) : 0
    skullJoint.rotation.set(0.3 * fall.side * slack, (back ? 0.35 : 1.15) * fall.side * tip, snap + (back ? 0.05 : 0.6) * tip)
    // Flung wide, loose at the sides, or one up and one down for a man on his
    // face. Folded in where there is a wall.
    const { tuckLeft, tuckRight } = fall
    if (!back) {
      if (tuckLeft) swing(reachArm, 0.1, 2.3, -1.3, slack)
      else swing(reachArm, -0.6, 1.2, 1, slack)
      swing(gripArm, 0.6, -2.5, -1.2, slack)
    } else {
      if (tuckLeft) swing(reachArm, 0, -0.2, -1.2, slack)
      else if (fall.head) swing(reachArm, 0.4, 2.2, -0.3, slack)
      else swing(reachArm, -0.1, 2.3, 0.2, slack)
      if (tuckRight) swing(gripArm, 0.3, -0.1, -1.2, slack)
      else if (fall.head) swing(gripArm, -1, -1.5, -1, slack)
      else swing(gripArm, 0.2, -2.2, 0.3, slack)
    }

    // The boots hold their ground until the hips drag them out.
    const drag = smoothstep(age, back ? 0.2 : 0.12, 0.52)
    const away = -Math.sin(axis),
      along = Math.cos(axis)
    for (let i = 0; i < 2; i++) {
      const foot = feet[i],
        { side } = foot
      const bent = side === fall.side
      const length = !back ? (bent ? 0.9 : 0.94) : fall.head ? (bent ? 0.5 : 0.72) : bent ? 0.76 : 0.92
      const wide = side * (back ? 1 : -1) * (fall.head ? 0.24 : 0.2)
      const fx = along * (reach - length) + away * wide,
        fz = away * (reach - length) - along * wide
      const wx = lerp(foot.fromX, fx, drag),
        wz = lerp(foot.fromZ, fz, drag)
      const lift = back ? (bent ? 0.115 : 0.1) : 0.19
      ankle.set(
        wx * c - wz * s,
        lerp(sole + foot.fromY * (1 - slack), lift + slopeAt(reach - length), drag) + 0.1 * Math.sin(Math.PI * drag),
        wx * s + wz * c,
      )
      hip.set(trunk.position.x, trunk.position.y, trunk.position.z + side * 0.095)
      fall.low = slopeAt(reach - length / 2)
      const toe = back ? (bent ? 0.35 : 1.15) : -1.3
      pose(i, back ? 0.15 : -0.6 * tip, toe * drag, -side * 0.4 * drag, 1)
    }

    const loose = clamp(deadAge / Math.max(0.42, fall.time), 0, 1)
    gun.position.lerpVectors(gunFrom, gunTo, loose)
    gun.position.y = Math.max(gunTo.y, lerp(gunFrom.y, gunTo.y, loose ** 2) + 0.12 * Math.sin(Math.PI * loose))
    gun.quaternion.slerpQuaternions(gunTurn, gunRest, smoothstep(loose, 0.05, 1))
    // The shading is baked for a man on his feet. Face up, his front is lit.
    cloth.color.setScalar(lit + (back ? 0.5 : 0) * tip)
  }

  function shade(x: number, y: number, z: number, down: number) {
    const ground = floor(x, y + 0.05, z)
    const above = Math.max(0, y - ground)
    const e = 0.12
    slope.set(
      floor(x - e, ground + 0.05, z) - floor(x + e, ground + 0.05, z),
      2 * e,
      floor(x, ground + 0.05, z - e) - floor(x, ground + 0.05, z + e),
    )
    // Off a ledge the difference is a cliff, not a slope.
    if (Math.abs(slope.x) > 0.3 || Math.abs(slope.z) > 0.3) slope.set(0, 1, 0)
    shadow.quaternion.setFromUnitVectors(up, slope.normalize())
    shadow.position.set(0, ground - y + 0.012, 0)
    shadow.scale.setScalar(Math.max(0.35, 1 - above * 0.13))
    let strength = Math.max(0.25, 1 - above * 0.2)
    if (down) {
      // Spread out under a body.
      shadow.rotateY(fall.axis)
      shadow.scale.x *= 1 + 0.75 * down
      shadow.position.addScaledVector(offset.set(1, 0, 0).applyQuaternion(shadow.quaternion), fall.shift * down)
      strength *= 1 - 0.2 * down
    }
    ;(shadow.material as T.MeshBasicMaterial).opacity = strength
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
    magazine.position.copy(rifle.position)
    magazine.position.lerp(offset.sub(gun.position), held)
    magazine.visible = t < 0.82 || t > 0.96
  }

  function muzzle(out: T.Vector3) {
    return aim.localToWorld(out.copy(barrel))
  }
  return { group, update, hurt, muzzle, reset, parts: { torso, head, support, grip, rifle, magazine, legs } }
}
