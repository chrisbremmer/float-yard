import { advance, step, spawn } from './move'
import { drawHUD, resizeHUD } from './hud'
import * as T from 'three'
import { yard } from './yard'
import { panorama } from './sky'
import { createActor } from './actor'
import { createWeapon } from './weapon'

const view = document.querySelector<HTMLCanvasElement>('#view')!
const renderer = new T.WebGLRenderer({ canvas: view, antialias: true })
const scene = new T.Scene(),
  arms = new T.Scene()
const camera = new T.PerspectiveCamera(62.2, 4 / 3, 0.04, 170)
const hands = new T.PerspectiveCamera(60, 4 / 3, 0.01, 10)
const sky = panorama()
const sun = new T.DirectionalLight(0xffffff, 2)
sun.position.set(-0.36, 1, -0.41)
const actor = createActor(),
  gun = createWeapon()
scene.add(sky, yard(), actor.group, sun, new T.HemisphereLight(0xffffff, 0xbba592, 1.65))
arms.add(gun)
camera.rotation.order = 'YXZ'
renderer.autoClear = false

const help = document.querySelector('aside')!
help.addEventListener("click", () => { help.hidden = true })
const keys = new Set<string>()
const player = spawn()
let moving = false,
  elapsed = 0,
  last = 0,
  debt = 0,
  bob = 0
function reset() {
  Object.assign(player, spawn())
  keys.clear()
  moving = false
  elapsed = debt = bob = 0
  help.hidden = true
  render()
}
let dragMode = false
async function capture() {
  if (dragMode) return
  try {
    await view.requestPointerLock({ unadjustedMovement: true })
  } catch {
    try {
      await view.requestPointerLock()
    } catch {
      dragMode = true
      moving = true
      view.style.cursor = 'grab'
    }
  }
}
view.addEventListener('click', capture)
document.addEventListener('pointerlockchange', () => {
  keys.clear()
  moving = document.pointerLockElement === view
  if (moving) help.hidden = true
  last = performance.now()
})
document.addEventListener('mousemove', (e) => {
  if (!help.hidden || (document.pointerLockElement !== view && !(dragMode && e.buttons === 1))) return
  player.yaw -= e.movementX * 0.002
  player.pitch = T.MathUtils.clamp(player.pitch - e.movementY * 0.002, -1.53, 1.53)
  moving = true
})
window.addEventListener('keydown', (e) => {
  if (e.repeat) return
  if (e.code === 'Escape') {
    keys.clear()
    moving = false
    help.hidden = true
  }
  if (e.code === 'KeyH') {
    help.hidden = !help.hidden
    keys.clear()
    return
  }
  if (e.code === 'KeyR') {
    if (document.pointerLockElement) document.exitPointerLock()
    reset()
    return
  }
  if (!help.hidden) return
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyC', 'Space', 'ShiftLeft'].includes(e.code)) {
    keys.add(e.code)
    moving = true
    e.preventDefault()
  }
})
window.addEventListener('keyup', (e) => keys.delete(e.code))
window.addEventListener('blur', () => {
  keys.clear()
  moving = false
})
// A looping pose study, landing on two real stepping stones. No AI or combat.
function jump(t: number) {
  const leg = 1.5,
    phase = (t + leg / 2) % (2 * leg)
  const u = Math.min(1, (phase % leg) / leg)
  const across = phase >= leg ? 1 - u : u
  const lift = 4 * u * (1 - u)
  actor.group.position.set(-4.54 + 3.6 * across, 3.2 + 2.8 * lift, -5.4 - 5.8 * across)
  actor.pose(t, Math.min(1, lift * 1.35))
}
function render() {
  camera.position.set(player.x, player.y + player.eye, player.z)
  camera.rotation.set(player.pitch, player.yaw, 0)
  sky.position.copy(camera.position)
  jump(elapsed)
  gun.position.set(Math.sin(elapsed * 8) * bob * 0.008, Math.sin(elapsed * 16) * bob * 0.006, 0)
  renderer.clear()
  renderer.render(scene, camera)
  renderer.clearDepth()
  renderer.render(arms, hands)
  drawHUD(elapsed, player.yaw, moving, dragMode)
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
  if (moving && help.hidden) {
    debt += dt
    while (debt >= step) {
      advance(player, keys)
      elapsed += step
      debt -= step
    }
    const weight = player.ground ? Math.hypot(player.vx, player.vz) / 6 : 0
    bob += (weight - bob) * Math.min(1, dt * 10)
    render()
  }
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
