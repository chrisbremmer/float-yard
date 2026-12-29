import type { Player } from './move'
import type { Rifle } from './rifle'
import type { Target } from './range'
import type { Rival, Session } from './protocol'
import { winningScore } from './duel'

const canvas = document.querySelector<HTMLCanvasElement>('#hud')!
const c = canvas.getContext('2d')!
// Chiselled LCD segments in the 1448x1086 artboard coordinate system.
const digits: Record<string, string> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abdeg',
  '3': 'abcdg',
  '4': 'bcfg',
  '5': 'acdfg',
  '6': 'acdefg',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
}
function number(str: string, x: number, y: number) {
  c.save()
  c.translate(x, y)
  for (const digit of str) {
    if (digit === ':') {
      c.fillRect(4, 6, 5, 5)
      c.fillRect(4, 17, 5, 5)
      c.translate(15, 0)
      continue
    }
    if (digit === '1') {
      c.fillRect(7, 1, 4, 25)
      c.fillRect(2, 5, 6, 4)
      c.fillRect(2, 22, 14, 4)
    } else
      for (const segment of digits[digit]) {
        const i = 'abcdefg'.indexOf(segment)
        c.save()
        c.translate([2, 14, 14, 2, 0, 0, 2][i], [0, 2, 13, 22, 13, 2, 11][i])
        if (i !== 0 && i !== 3 && i !== 6) {
          c.translate(4, 0)
          c.rotate(Math.PI / 2)
          c.scale(0.79, 1)
        }
        c.fill(new Path2D('M-1 2L1 0H13L15 2L13 4H1Z'))
        c.restore()
      }
    c.translate(21, 0)
  }
  c.restore()
}
export function resizeHUD() {
  canvas.width = innerWidth * devicePixelRatio
  canvas.height = innerHeight * devicePixelRatio
}
export const newScore = () => ({
  hits: 0,
  kills: 0,
  heads: 0,
  lastHit: -100,
  lastKill: -100,
  head: false,
  notice: '',
  until: -1,
})
// Fit the 1086-line artboard to the window and return its size in artboard units.
// The radar and everything around the crosshair use this scale.
const fit = () => Math.min(canvas.height / 1086, canvas.width / 1050)
function use(scale: number) {
  c.resetTransform()
  c.scale(scale, scale)
  return { w: canvas.width / scale, h: canvas.height / scale }
}
function begin() {
  c.resetTransform()
  c.shadowBlur = 0
  c.clearRect(0, 0, canvas.width, canvas.height)
  return use(fit())
}
// Words and numbers never shrink below their size at 1280x720, and grow on
// ultrawide screens, where the corners are far from the middle.
function lettering(zoom: number) {
  const { width, height } = canvas
  const least = Math.min((720 / 1086) * devicePixelRatio, width / 760)
  const wide = Math.min(1.3, width / height / (16 / 9))
  return use(Math.max(fit(), least) * Math.max(zoom, wide))
}
function radar(p: Player, dots: { x: number; z: number }[]) {
  c.fillStyle = 'rgba(45,171,72,.39)'
  c.beginPath()
  c.arc(100, 100, 92, 0, 2 * Math.PI)
  c.fill()
  c.fillStyle = '#4aff804f'
  c.beginPath()
  c.moveTo(100, 100)
  c.arc(100, 100, 92, -2.31, -0.76)
  c.fill()
  c.fillStyle = '#8ef870'
  c.fillRect(98, 98, 4, 4)
  for (const dot of dots) {
    const x = dot.x - p.x,
      y = dot.z - p.z
    const radius = Math.min(3.6, 86 / Math.hypot(x, y))
    c.beginPath()
    c.arc(
      100 + (x * Math.cos(p.yaw) - y * Math.sin(p.yaw)) * radius,
      100 + (y * Math.cos(p.yaw) + x * Math.sin(p.yaw)) * radius,
      2.8,
      0,
      2 * Math.PI,
    )
    c.fill()
  }
}
function crosshair(w: number, h: number, p: Player, gun: Rifle, lit: boolean) {
  const gap = 14 + Math.min(43, gun.spread(p) * 425) + gun.kick * 7
  c.fillStyle = lit ? '#fff4b0' : '#a2ff43'
  if (gun.reloadAge < 0)
    for (const i of [-1, 1]) {
      c.fillRect(w / 2 - 1.5, h / 2 + i * gap - 5.5, 3, 11)
      c.fillRect(w / 2 + i * gap - 5.5, h / 2 - 1.5, 11, 3)
    }
}
function amber() {
  c.shadowColor = '#4e281488'
  c.shadowBlur = 2
  c.fillStyle = '#ffcb54'
  c.strokeStyle = '#ffcf60'
  c.lineWidth = 2.5
}
function cross(h: number) {
  c.save()
  c.translate(27, h - 54)
  c.stroke(new Path2D('M0 9H9V0H18V9H27V18H18V27H9V18H0Z'))
  c.fillRect(12, 3, 3, 21)
  c.fillRect(3, 12, 21, 3)
  c.restore()
}
function magazine(w: number, h: number, gun: Rifle) {
  if (gun.ammo <= 5) c.fillStyle = '#ff9060'
  number(String(gun.ammo).padStart(2, '0'), w - 169, h - 57)
  c.fillRect(w - 112, h - 57, 3, 28)
  c.font = 'bold 38px monospace'
  c.fillText('∞', w - 57, h - 33)
}
// Leaves text aligned right.
function reloading(w: number, h: number, gun: Rifle) {
  c.textAlign = 'right'
  if (gun.reloadAge >= 0) {
    c.fillText('RELOADING', w - 26, h - 89)
    c.fillRect(w - 168, h - 81, 142 * gun.reloadFraction, 3)
  } else if (!gun.ammo) c.fillText('R   RELOAD', w - 26, h - 89)
}

export function drawHUD(
  time: number,
  p: Player,
  active: boolean,
  dragMode: boolean,
  gun: Rifle,
  targets: Target[],
  stats: ReturnType<typeof newScore>,
) {
  const board = begin()
  radar(
    p,
    targets.filter((t) => t.mesh.visible && t.hp > 0).map((t) => t.mesh.position),
  )
  crosshair(board.w, board.h, p, gun, time - stats.lastHit < 0.1)
  const { w, h } = lettering(1)
  amber()
  cross(h)
  c.save()
  c.translate(222, h - 53)
  c.stroke(new Path2D('M0 0H25Q25 22 12 27Q0 22 0 0Z'))
  c.fill(new Path2D('M4 4H21Q21 17 12 23Q4 17 4 4Z'))
  c.restore()
  number('100', 76, h - 55)
  number('80', 284, h - 55)
  const seconds = Math.floor(time) % 6000
  number(Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'), w / 2 - 33, h - 55)
  magazine(w, h, gun)
  c.font = 'bold 20px monospace'
  c.fillStyle = '#ffe97e'
  if (time < stats.until) c.fillText(stats.notice, 24, h - 113)
  else if (time < 8) c.fillText('[Night Wharf] Gravity ' + p.gravity, 24, h - 113)
  if (!active) c.fillText('Click to train   ·   H controls', 24, h - 82)
  else if (time < 6) c.fillText('R reload   G gravity   H controls', 24, h - 82)
  if (active && dragMode && time < 8) c.fillText('Drag to look  ·  F to fire', 24, h - 142)
  c.textAlign = 'right'
  if (gun.fired)
    c.fillText(
      stats.kills + ' down    ' + stats.heads + ' HS    ' + Math.round((stats.hits / gun.fired) * 100) + '%',
      w - 24,
      42,
    )
  if (time - stats.lastKill < 1.5) c.fillText(stats.head ? 'HEADSHOT' : 'TARGET DOWN', w - 24, 76)
  reloading(w, h, gun)
  c.textAlign = 'left'
}

export type DuelView = {
  active: boolean
  dragMode: boolean
  // Times share the clock passed as `time`, in seconds.
  lastHit: number
  lastHurt: number
  hurtAngle: number // bearing of the shooter in radians. 0 ahead, positive to the right
  feed: string[] // newest last. 'killer|victim' or 'killer|victim|head' draws the rifle
  rivalVisible: Rival | null // null keeps them off the radar
  notice: string // shown large while a point is being decided
  until: number
}

// Amber on blue sky or tan canyon needs a dark edge to stay readable.
function outlined(text: string, x: number, y: number) {
  c.save()
  c.shadowBlur = 0
  c.lineJoin = 'round'
  c.lineWidth = 5
  c.strokeStyle = '#1b120bd0'
  c.strokeText(text, x, y)
  c.fillText(text, x, y)
  c.restore()
}
function feedLine(line: string, right: number, y: number) {
  const [killer, victim, head] = line.split('|')
  c.textAlign = 'right'
  c.fillStyle = '#ffe97e'
  if (victim === undefined) {
    outlined(line, right, y)
    return
  }
  outlined(victim, right, y)
  let x = right - c.measureText(victim).width - 14
  c.fillStyle = '#ffcb54'
  if (head) {
    // A cap and a hole through it.
    c.save()
    c.translate(x - 20, y - 16)
    c.fill(new Path2D('M3 6Q10 -3 17 6V9H20V12H17V15Q14 19 10 19Q5 19 3 15ZM8 9V14H13V9Z'), 'evenodd')
    c.restore()
    x -= 30
  }
  c.save()
  c.translate(x - 50, y - 14)
  c.fill(new Path2D('M0 4H8L10 2H26V0H29V2H50V5H31V7H28L30 14H25L23 8H19L16 13H12L13 8H9L4 11H0Z'))
  c.restore()
  c.fillStyle = '#ffe97e'
  outlined(killer, x - 64, y)
}

// The one fact worth knowing at 4 points: who can end it now.
function matchPoint(mine: number, theirs: number) {
  const last = winningScore - 1
  if (mine === last && theirs === last) return 'NEXT POINT WINS'
  return mine === last ? 'YOUR MATCH POINT' : theirs === last ? "RIVAL'S MATCH POINT" : ''
}
const controls = ['W A S D   move', 'SPACE     jump', 'C         crouch', 'R         reload', 'H         all controls']
let openedAt = -100 // when the first point of a match went live

export function drawDuelHUD(time: number, session: Session, view: DuelView) {
  let { w, h } = begin()
  const { player: p, gun, seat, phase, link } = session
  const me = session.hp[seat],
    alive = me > 0
  const mine = session.score[seat],
    theirs = session.score[1 - seat]
  const closed = link === 'closed'

  // Which way it came from: a wedge on a ring around the crosshair.
  const hurt = time - view.lastHurt
  if (hurt >= 0 && hurt < 0.7) {
    c.save()
    c.translate(w / 2, h / 2)
    c.rotate(view.hurtAngle)
    c.globalAlpha = (1 - hurt / 0.7) ** 0.7
    c.fillStyle = '#e02a1c'
    c.beginPath()
    c.arc(0, 0, 262, -Math.PI / 2 - 0.3, -Math.PI / 2 + 0.3)
    c.arc(0, 0, 242, -Math.PI / 2 + 0.25, -Math.PI / 2 - 0.25, true)
    c.fill()
    c.restore()
  }
  radar(p, view.rivalVisible ? [view.rivalVisible] : [])
  const hit = time - view.lastHit
  if (alive && !closed && phase !== 'over' && phase !== 'waiting') crosshair(w, h, p, gun, hit >= 0 && hit < 0.1)
  if (hit >= 0 && hit < 0.22) {
    c.save()
    c.translate(w / 2, h / 2)
    c.rotate(Math.PI / 4)
    c.globalAlpha = 1 - hit / 0.3
    c.fillStyle = '#fff4b0'
    for (let i = 0; i < 4; i++) {
      c.rotate(Math.PI / 2)
      c.fillRect(13, -1.5, 13, 3)
    }
    c.restore()
  }

  ;({ w, h } = lettering(1.2))
  // Twice, for a dark edge: amber alone disappears against sand.
  for (let i = 0; i < 2; i++) {
    amber()
    c.shadowColor = '#1b120b'
    c.shadowBlur = 5 * devicePixelRatio
    if (me <= 27) c.fillStyle = c.strokeStyle = '#ff7048'
    cross(h)
    number(String(Math.max(0, Math.round(me))), 76, h - 55)
    c.fillStyle = '#ffcb54'
    magazine(w, h, gun)
  }
  c.shadowBlur = 0

  const middle = (text: string, size: number, y: number, color = '#ffcb54') => {
    c.textAlign = 'center'
    c.font = `bold ${size}px monospace`
    c.fillStyle = color
    outlined(text, w / 2, y)
  }
  const pale = '#ffe97e',
    red = '#ff7048'
  const top = h * 0.27
  if (phase !== 'waiting' || mine + theirs) middle(`YOU ${mine} : ${theirs} RIVAL`, 28, 44)
  const edge = phase === 'over' || phase === 'down' ? '' : matchPoint(mine, theirs)
  if (link === 'stalled' && phase !== 'paused') middle(session.message || 'Connection problem', 20, 78, red)
  else if (edge && !closed) middle(edge, 24, 80, pale)

  // Large lines sit above the crosshair and clear of the opponent's body. With
  // the mouse free the lobby panel is up and has the details, so only headline.
  if (closed) middle(phase === 'waiting' ? 'NOT CONNECTED' : 'DISCONNECTED', 38, top)
  else if (phase === 'countdown') {
    middle(String(Math.max(1, Math.ceil(session.remaining))), 92, h * 0.25 + 68)
    middle(mine + theirs ? `ROUND ${mine + theirs + 1}` : `FIRST TO FIVE · GRAVITY ${session.gravity}`, 24, h * 0.25 - 24, pale)
    if (!view.active) middle('CLICK TO PLAY', 28, h * 0.25 + 108)
  } else if (phase === 'over') middle(mine > theirs ? 'YOU WIN' : 'YOU LOSE', 56, top)
  else if (phase === 'paused') {
    middle('PAUSED', 38, top)
    if (view.active) {
      if (session.message) middle(session.message, 20, top + 34, pale)
      middle('This point will be replayed. Esc opens the menu.', 20, top + 62, pale)
    }
  } else if (phase === 'waiting') {
    if (link === 'up' && session.ready[seat]) middle('WAITING…', 38, top)
  } else if (!view.active) middle('CLICK TO PLAY', 38, top)
  else if (phase === 'down' && view.notice && time < view.until) middle(view.notice, 38, top)

  c.textAlign = 'left'
  c.font = 'bold 20px monospace'
  c.fillStyle = pale
  if (phase !== 'down' && phase !== 'over' && time < view.until) outlined(view.notice, 24, h - 113)
  if (view.dragMode && phase === 'countdown') outlined('Drag to look  ·  F to fire', 24, h - 82)
  // The first seconds of a match, low on the left, away from the fight.
  if (phase !== 'live' || mine + theirs) openedAt = time
  if (view.active && !closed && !(mine + theirs) && (phase === 'countdown' || (phase === 'live' && time - openedAt < 7)))
    controls.forEach((line, i) => outlined(line, 24, h - 145 + (i - controls.length + 1) * 26))
  if (link === 'up' || link === 'stalled') {
    // Slow or sparse updates turn the readout red. Otherwise it stays quiet.
    const poor = session.ping > 260 || session.rate < 8
    c.fillStyle = poor ? red : pale
    outlined(`${Math.round(session.ping)} ms${poor ? ' SLOW' : ''}`, (208 * fit()) / c.getTransform().a, 42)
  }

  view.feed.slice(-4).forEach((line, i) => feedLine(line, w - 24, 42 + i * 32))
  c.fillStyle = pale
  c.shadowColor = '#1b120b'
  c.shadowBlur = 5 * devicePixelRatio
  if (alive && !closed) reloading(w, h, gun)
  c.shadowBlur = 0
  c.textAlign = 'left'
}
