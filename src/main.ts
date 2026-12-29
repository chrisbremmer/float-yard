import { advance, step, spawn } from './move'
import { drawDuelHUD, drawHUD, newScore, resizeHUD } from './hud'
import * as T from 'three'
import { yard } from './yard'
import { panorama } from './sky'
import { Target, trace } from './range'
import { createWeapon, poseWeapon } from './weapon'
import { capacity, Rifle, type Shot } from './rifle'
import { YardAudio } from './audio'
import { effects } from './effects'
import { DuelView } from './duel-view'
import { createLobby } from './lobby'
import { openRoom, type Room } from './platform'
import type { Session } from './protocol'
import { hostDuel, joinDuel, openYards } from './session'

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
let player = spawn()
let rifle = new Rifle(),
  stats = newScore()
let active = false,
  dragMode = false,
  practice = true,
  trigger = false
let sensitivity = 0.002,
  volume = 0.7,
  muted = false
// Your settings outlive a refresh, where the browser allows it.
const settingsKey = 'float-yard-settings'
try {
  const saved = JSON.parse(localStorage.getItem(settingsKey) ?? '{}')
  if (saved.sensitivity >= 0.0004 && saved.sensitivity <= 0.006) sensitivity = saved.sensitivity
  if (saved.volume >= 0 && saved.volume <= 1) volume = saved.volume
  muted = saved.muted === true
} catch {}
audio.setVolume(muted ? 0 : volume)
function remember() {
  try {
    localStorage.setItem(settingsKey, JSON.stringify({ sensitivity, volume, muted }))
  } catch {}
}
let elapsed = 0,
  last = 0,
  debt = 0,
  bob = 0,
  land = 0,
  stride = 0,
  foot = 1
// Keys that went down since the last step. A tap counts even if it's over.
const tapped = new Set<string>()
const clinks: number[] = []
let duel: DuelView | null = null,
  session: Session | null = null
let locked = false
// A click or key lasts at least one step, however short it was.
let pressed = false,
  reloading = false

function notify(message: string) {
  stats.notice = message
  stats.until = elapsed + 2
  if (!active) render()
}
function clear() {
  keys.clear()
  tapped.clear()
  trigger = pressed = reloading = false
  // A duel's player belongs to its command history. Never edit it from here.
  if (session) return
  player.jumpHeld = false
  player.jumpBuffer = 0
  rifle.release()
}
function press() {
  if (session) pressed = true
  else rifle.press()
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
  // Without pointer lock you can still drag to look. Keep trying on every
  // click: a refusal is often just a window that wasn't in front yet.
  if (dragMode) start()
  try {
    await view.requestPointerLock({ unadjustedMovement: true })
  } catch {
    try {
      await view.requestPointerLock()
    } catch {
      // Chrome also refuses for a moment after Esc.
      if (locked) {
        notify('Click again to capture the mouse')
        return
      }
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
    if (!deciding()) void capture()
    return
  }
  start()
  trigger = true
  press()
})
window.addEventListener('mouseup', (e) => {
  if (!e.button) trigger = false
})
document.addEventListener('pointerlockchange', () => {
  // Keys already held when the mouse is caught stay held.
  if (document.pointerLockElement === view) {
    locked = true
    dragMode = false
    view.style.cursor = ''
    start()
    help.hidden = true
  } else {
    // The mouse is free but your fingers may not be. In a duel a key you still
    // hold keeps working, into the rematch too. Losing focus releases it.
    const held = session ? [...keys] : []
    clear()
    for (const code of held) keys.add(code)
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
// Ctrl+W closes the tab outside macOS and no page can stop it, so Ctrl only
// crouches where it is safe. C works everywhere.
const mac = /Mac/.test(navigator.platform)
const moves = [
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyC',
  ...(mac ? ['ControlLeft'] : []),
  'Space',
  'ShiftLeft',
  'ShiftRight',
  'KeyF',
]
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.altKey || e.target instanceof HTMLInputElement) return
  // In a duel, Ctrl+R is someone crouching to reload, not asking for a refresh.
  if (moves.includes(e.code) || e.code === 'Backspace' || (session && e.ctrlKey && e.code === 'KeyR')) e.preventDefault()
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
    if (!session) reset()
    return
  }
  if (!help.hidden) return
  audio.unlock()
  if (moves.includes(e.code)) {
    keys.add(e.code)
    start()
    if (e.code !== 'KeyF') tapped.add(e.code)
    if (e.code === 'KeyF') press()
    return
  }
  switch (e.code) {
    case 'KeyR':
      if (rifle.ammo < capacity) {
        start()
        if (session) reloading = true
        else rifle.reload()
      }
      break
    case 'KeyG':
      if (session) break
      if (!player.ground) {
        notify('Land first to change gravity')
        break
      }
      player.gravity = player.gravity === 400 ? 700 : player.gravity === 700 ? 800 : 400
      start()
      notify('[Night Wharf] Gravity ' + player.gravity)
      break
    case 'KeyB':
      if (session) break
      player.autoHop = !player.autoHop
      start()
      notify(player.autoHop ? 'Auto-hop enabled' : 'Manual jumps')
      break
    case 'KeyT':
      if (session) break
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
      remember()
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
      remember()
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
// Drawing only. Neither network corrections nor a fall may bend a shot.
function look() {
  aim()
  if (!session || !duel) return
  const { x, y, z } = session.correction
  camera.position.x += x
  camera.position.y += y
  camera.position.z += z
  if (!duel.dead) return
  const fall = T.MathUtils.smoothstep(elapsed - duel.deadAt, 0, 0.42)
  camera.position.y = T.MathUtils.lerp(camera.position.y, player.y + 0.24, fall)
  camera.rotation.z = 1.1 * fall
}
function duelShot(shot: Shot) {
  if (!duel) return
  const hit = duel.shot(shot, elapsed)
  clinks.push(elapsed + 0.41)
  if (hit.part) return
  aim()
  direction.set(shot.x, shot.y, -1).normalize().applyQuaternion(camera.quaternion)
  ray.set(camera.position, direction)
  const surface = ray.intersectObject(world, true)[0]
  if (!surface) return
  fx.impact(elapsed, surface)
  audio.play('impact', 0.65 / (1 + surface.distance * 0.07))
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
  const over = [...tapped].filter((code) => !keys.has(code))
  for (const code of over) keys.add(code)
  let shot: Shot | undefined
  if (session) {
    shot = session.tick(keys, trigger || keys.has('KeyF'), pressed, reloading)
    pressed = reloading = false
  } else advance(player, keys)
  for (const code of over) keys.delete(code)
  tapped.clear()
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
  if (session) {
    if (shot) duelShot(shot)
    return
  }
  for (const target of targets) target.update(elapsed, practice)
  shot = rifle.tick(player, trigger || keys.has('KeyF'), (id) => audio.play(id))
  if (shot) shoot(shot)
}
function render() {
  look()
  sky.position.copy(camera.position)
  if (!elapsed && !session) for (const target of targets) target.update(0, false)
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
  if (!duel?.dead) renderer.render(arms, hands)
  if (session && duel)
    drawDuelHUD(elapsed, session, {
      active,
      dragMode,
      lastHit: duel.lastHit,
      lastHurt: duel.lastHurt,
      hurtAngle: duel.hurtAngle,
      feed: duel.feed,
      rivalVisible: duel.onRadar,
      notice: elapsed < stats.until ? stats.notice : duel.notice,
      until: Math.max(stats.until, duel.until),
    })
  else drawHUD(elapsed, player, active, dragMode, rifle, targets, stats)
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

// Online play. The yard list is live for as long as the page is open.
let lobbyRoom: Room | null = null,
  online: 'connecting' | 'yes' | 'no' = 'connecting',
  note = ''
// Survives a reload of this tab, so a refresh keeps your seat and the score.
function token() {
  let id = ''
  try {
    id = sessionStorage.getItem('float-yard-seat') ?? ''
  } catch {}
  if (!/^[a-z0-9]{16}$/.test(id)) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => (n % 36).toString(36)).join('')
    try {
      sessionStorage.setItem('float-yard-seat', id)
    } catch {}
  }
  return id
}
function enter(next: Session) {
  if (session) leave()
  if (document.pointerLockElement) document.exitPointerLock()
  clear()
  session = next
  player = next.player
  rifle = next.gun
  clinks.length = 0
  stats = newScore()
  fx.reset()
  elapsed = debt = bob = land = stride = 0
  for (const target of targets) target.mesh.visible = false
  duel = new DuelView(next, scene, world, fx, audio)
  session.setAway(document.hidden)
}
function leave() {
  if (!session) return
  session.leave()
  duel?.dispose()
  session = duel = null
  player = spawn()
  rifle = new Rifle()
  reset()
}
const lobby = createLobby({
  host(gravity) {
    audio.unlock()
    if (lobbyRoom) enter(hostDuel(lobbyRoom, { gravity, token: token() }))
  },
  join(code) {
    audio.unlock()
    if (lobbyRoom) enter(joinDuel(lobbyRoom, { code, token: token() }))
  },
  ready() {
    audio.unlock()
    session?.setReady()
    // Same click, so you are holding the mouse when the countdown starts.
    if (document.pointerLockElement !== view) void capture()
  },
  leave,
})
openRoom().then(
  (room) => {
    lobbyRoom = room
    online = 'yes'
    resume(room)
  },
  (error) => {
    online = 'no'
    note = error instanceof Error ? error.message : 'Online play is unavailable here.'
  },
)
document.addEventListener('visibilitychange', () => session?.setAway(document.hidden))
// Frames stop while hidden. Keep the seat, and keep answering whoever joins.
setInterval(() => document.hidden && session?.update(performance.now()), 1000)
// A refresh shouldn't cost you the match. The note is written only as a page
// closes, so a duplicated tab never finds one and can't take your seat.
const resumeKey = 'float-yard-resume'
window.addEventListener('pagehide', () => {
  if (!session || session.link === 'closed') return
  try {
    const { seat, code, gravity, score } = session
    sessionStorage.setItem(resumeKey, JSON.stringify({ seat, code, gravity, score, at: Date.now() }))
  } catch {}
})
function resume(room: Room) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(resumeKey) ?? 'null')
    sessionStorage.removeItem(resumeKey)
    if (!saved || Date.now() - saved.at > 20000 || !/^\d{6}$/.test(saved.code)) return
    const score: [number, number] = [Number(saved.score[0]) || 0, Number(saved.score[1]) || 0]
    if (saved.seat === 1) enter(joinDuel(room, { code: saved.code, token: token(), patient: true }))
    else enter(hostDuel(room, { gravity: saved.gravity, code: saved.code, score, token: token() }))
  } catch {}
}

// Between fights there are buttons to press and reasons to read, so the panel
// stays up. The mouse is only held for them once you have said you're ready.
const fighting = () =>
  !!session && (session.link === 'up' || session.link === 'stalled') && session.phase !== 'waiting' && session.phase !== 'over'
const deciding = () => !!session && !fighting() && (session.link === 'closed' || !session.ready[session.seat])

function frame(now: number) {
  // A duel keeps running while the mouse is free. The rival doesn't wait.
  const dt = Math.min(session ? 0.25 : 0.1, Math.max(0, (now - last) / 1000))
  last = now
  if (document.pointerLockElement && deciding()) document.exitPointerLock()
  lobby.show({
    online,
    note,
    yards: lobbyRoom && !session ? openYards(lobbyRoom) : [],
    session,
    captured: (!session || fighting()) && (document.pointerLockElement === view || (dragMode && active)),
  })
  if (session && duel) {
    // Play first, then talk. A shot is judged against the rival as last drawn,
    // the one you aimed at, and fresh input leaves in this same frame.
    debt += dt
    while (debt >= step) {
      tick()
      debt -= step
    }
    session.update(now)
    duel.update(elapsed, dt)
    render()
  } else if (active && help.hidden) {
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

// Read-only hook for the scripted live test. Compiled out of every real build.
if (import.meta.env.VITE_RIG) Object.assign(window, { yard: () => ({ session, duel }) })
