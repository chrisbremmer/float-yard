import { advance, step, spawn } from './move'
import { drawHUD, newScore, resizeHUD } from './hud'
import * as T from 'three'
import { yard } from './yard'
import { panorama } from './sky'
import { Target, trace } from './range'
import { createWeapon, poseWeapon } from './weapon'
import { capacity, Rifle, type Shot } from './rifle'
import { YardAudio } from './audio'
import { effects } from './effects'

const view = document.querySelector<HTMLCanvasElement>('#view')!
const renderer = new T.WebGLRenderer({ canvas: view, antialias: true })
const scene = new T.Scene(),
  arms = new T.Scene()
const camera = new T.PerspectiveCamera(62.2, 4 / 3, 0.04, 170)
const hands = new T.PerspectiveCamera(60, 4 / 3, 0.01, 10)
const sky = panorama(),
  world = yard(),
  gun = createWeapon()
const targets = [0, 1, 2, 3].map((i) => new Target(i))
scene.add(sky, world, ...targets.map((t) => t.mesh))
arms.add(gun)
const fx = effects(scene, gun, arms)
const audio = new YardAudio()
const ray = new T.Raycaster()
const direction = new T.Vector3()
renderer.autoClear = false
const help = document.querySelector('aside')!
const keys = new Set<string>()
const player = spawn()
let rifle = new Rifle(),
  stats = newScore()
let active = false,
  dragMode = false,
  practice = true,
  trigger = false,
  spaceTap = false
let sensitivity = 0.002,
  volume = 0.7,
  muted = false
let elapsed = 0,
  last = 0,
  debt = 0,
  bob = 0,
  land = 0,
  stride = 0,
  foot = 1
const clinks: number[] = []

function notify(message: string) {
  stats.notice = message
  stats.until = elapsed + 2
  if (!active) render()
}
function clear() {
  keys.clear()
  trigger = spaceTap = player.jumpHeld = false
  player.jumpBuffer = 0
  rifle.release()
}
function reset() {
  if (document.pointerLockElement) document.exitPointerLock()
  clear()
  active = false
  help.hidden = true
  practice = true
  elapsed = debt = bob = land = stride = 0
  Object.assign(player, spawn())
  stats = newScore()
  rifle = new Rifle()
  for (const t of targets) t.reset()
  clinks.length = 0
  fx.reset()
  render()
}
function start() {
  if (!active) last = performance.now()
  active = true
}
async function capture() {
  audio.unlock()
  if (dragMode) {
    start()
    return
  }
  try {
    await view.requestPointerLock({ unadjustedMovement: true })
  } catch {
    try {
      await view.requestPointerLock()
    } catch {
      dragMode = true
      start()
      view.style.cursor = 'grab'
    }
  }
}
function toggleHelp() {
  clear()
  help.hidden = !help.hidden
  last = performance.now()
}
help.addEventListener('click', toggleHelp)
view.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !help.hidden) return
  if (document.pointerLockElement !== view) {
    void capture()
    return
  }
  start()
  trigger = true
  rifle.press()
})
window.addEventListener('mouseup', (e) => {
  if (!e.button) trigger = false
})
document.addEventListener('pointerlockchange', () => {
  clear()
  if (document.pointerLockElement === view) {
    start()
    help.hidden = true
  } else {
    active = false
    render()
  }
})
document.addEventListener('mousemove', (e) => {
  if (!help.hidden || (document.pointerLockElement !== view && !(dragMode && e.buttons === 1))) return
  player.yaw -= e.movementX * sensitivity
  player.pitch = T.MathUtils.clamp(player.pitch - e.movementY * sensitivity, -1.53, 1.53)
  start()
})
const moves = [
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyC',
  'ControlLeft',
  'Space',
  'ShiftLeft',
  'ShiftRight',
  'KeyF',
]
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.altKey) return
  if (moves.includes(e.code) || e.code === 'Backspace') e.preventDefault()
  if (e.repeat) return
  if (e.code === 'Escape') {
    clear()
    active = false
    help.hidden = true
    render()
    return
  }
  if (e.code === 'KeyH') {
    toggleHelp()
    return
  }
  if (e.code === 'Backspace') {
    reset()
    return
  }
  if (!help.hidden) return
  audio.unlock()
  if (moves.includes(e.code)) {
    keys.add(e.code)
    start()
    if (e.code === 'Space') spaceTap = true
    if (e.code === 'KeyF') rifle.press()
    return
  }
  switch (e.code) {
    case 'KeyR':
      if (rifle.ammo < capacity) {
        start()
        rifle.reload()
      }
      break
    case 'KeyG':
      if (!player.ground) {
        notify('Land first to change gravity')
        break
      }
      player.gravity = player.gravity === 400 ? 700 : player.gravity === 700 ? 800 : 400
      start()
      notify('[Night Wharf] Gravity ' + player.gravity)
      break
    case 'KeyB':
      player.autoHop = !player.autoHop
      start()
      notify(player.autoHop ? 'Auto-hop enabled' : 'Manual jumps')
      break
    case 'KeyT':
      practice = !practice
      start()
      notify(practice ? 'Fixed targets enabled' : 'Jumper only')
      break
    case 'BracketLeft':
    case 'BracketRight':
      sensitivity = T.MathUtils.clamp(
        sensitivity + (e.code === 'BracketLeft' ? -0.0002 : 0.0002),
        0.0004,
        0.006,
      )
      start()
      notify('Sensitivity ' + Math.round(sensitivity * 50000) + '%')
      break
    case 'KeyM':
    case 'Equal':
    case 'Minus':
      if (e.code === 'KeyM') muted = !muted
      else {
        volume = T.MathUtils.clamp(Math.round(volume * 10) + (e.code === 'Equal' ? 1 : -1), 0, 10) / 10
        muted = false
      }
      audio.setVolume(muted ? 0 : volume)
      start()
      notify(muted ? 'Muted' : 'Volume ' + Math.round(volume * 100) + '%')
      break
  }
})
window.addEventListener('keyup', (e) => keys.delete(e.code))
window.addEventListener('blur', () => {
  clear()
  active = false
  render()
})

function aim() {
  camera.position.set(player.x, player.y + player.eye, player.z)
  camera.rotation.set(Math.min(1.56, player.pitch + rifle.pitch), player.yaw + rifle.yaw, 0, 'YXZ')
}
function shoot(shot: Shot) {
  aim()
  direction.set(shot.x, shot.y, -1).normalize().applyQuaternion(camera.quaternion)
  ray.set(camera.position, direction)
  const { victim, surface } = trace(world, targets, ray)
  fx.fire(elapsed)
  audio.play('shot')
  clinks.push(elapsed + 0.41)
  if (victim) {
    const { target, part } = victim
    stats.lastHit = elapsed
    stats.hits++
    if (target.hit(part, elapsed)) {
      stats.lastKill = elapsed
      stats.head = part === 'head'
      stats.kills++
      if (stats.head) stats.heads++
      audio.play(stats.head ? 'head' : 'kill')
    } else audio.play('hit')
  } else if (surface) {
    fx.impact(elapsed, surface)
    audio.play('impact', 0.65 / (1 + surface.distance * 0.07))
  }
}
function tick() {
  const grounded = player.ground,
    vy = player.vy
  const tap = spaceTap && !keys.has('Space')
  if (tap) keys.add('Space')
  advance(player, keys)
  if (tap) keys.delete('Space')
  spaceTap = false
  elapsed += step
  const speed = Math.hypot(player.vx, player.vz)
  const weight = player.ground ? speed / 6 : 0
  bob += (weight - bob) * step * 12
  land = Math.max(0, land - step / 0.18)
  if (grounded && !player.ground && player.vy > 0) audio.play('jump')
  if (!grounded && player.ground && vy < -1) {
    land = Math.min(1, -vy / 8)
    stride = 0
    audio.play('land', land)
  }
  if (player.ground) {
    stride += step * speed
    if (stride >= 1.88) {
      stride -= 1.88
      foot *= -1
      if (speed > 3) audio.play(player.y < 0.02 ? 'sand' : 'step', 0.84, 0.13 * foot)
    }
  } else stride = 0
  if (clinks[0] <= elapsed) {
    audio.play('shell', 0.58, 0.55)
    clinks.shift()
  }
  for (const target of targets) target.update(elapsed, practice)
  const shot = rifle.tick(player, trigger || keys.has('KeyF'), (id) => audio.play(id))
  if (shot) shoot(shot)
}
function render() {
  aim()
  sky.position.copy(camera.position)
  if (!elapsed) for (const target of targets) target.update(0, false)
  poseWeapon(
    gun,
    elapsed,
    bob,
    rifle.kick,
    rifle.reloadFraction,
    T.MathUtils.clamp((1.6 - player.eye) / 0.8, 0, 1),
    land,
  )
  fx.draw(elapsed)
  renderer.clear()
  renderer.render(scene, camera)
  renderer.clearDepth()
  renderer.render(arms, hands)
  drawHUD(elapsed, player, active, dragMode, rifle, targets, stats)
}
function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
  renderer.setSize(innerWidth, innerHeight, false)
  for (const c of [camera, hands]) {
    c.aspect = innerWidth / innerHeight
    c.updateProjectionMatrix()
  }
  resizeHUD()
  render()
}
window.addEventListener('resize', resize)
resize()
function frame(now: number) {
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000))
  last = now
  if (active && help.hidden) {
    debt += dt
    while (debt >= step) {
      tick()
      debt -= step
    }
    render()
  }
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
