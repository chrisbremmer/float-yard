import type { Player } from './move'
import type { Rifle } from './rifle'
import type { Target } from './range'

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
export function drawHUD(
  time: number,
  p: Player,
  active: boolean,
  dragMode: boolean,
  gun: Rifle,
  targets: Target[],
  stats: ReturnType<typeof newScore>,
) {
  const yaw = p.yaw
  c.resetTransform()
  c.clearRect(0, 0, canvas.width, canvas.height)
  const scale = Math.min(canvas.height / 1086, canvas.width / 1050)
  const w = canvas.width / scale,
    h = canvas.height / scale
  c.scale(scale, scale)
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
  for (const target of targets) {
    if (!target.mesh.visible || target.hp <= 0) continue
    const x = target.mesh.position.x - p.x,
      y = target.mesh.position.z - p.z
    const radius = Math.min(3.6, 86 / Math.hypot(x, y))
    c.beginPath()
    c.arc(
      100 + (x * Math.cos(yaw) - y * Math.sin(yaw)) * radius,
      100 + (y * Math.cos(yaw) + x * Math.sin(yaw)) * radius,
      2.8,
      0,
      2 * Math.PI,
    )
    c.fill()
  }
  const gap = 14 + Math.min(43, gun.spread(p) * 425) + gun.kick * 7
  c.fillStyle = time - stats.lastHit < 0.1 ? '#fff4b0' : '#a2ff43'
  if (gun.reloadAge < 0)
    for (const i of [-1, 1]) {
      c.fillRect(w / 2 - 1.5, h / 2 + i * gap - 5.5, 3, 11)
      c.fillRect(w / 2 + i * gap - 5.5, h / 2 - 1.5, 11, 3)
    }
  c.shadowColor = '#4e281488'
  c.shadowBlur = 2
  c.fillStyle = '#ffcb54'
  c.strokeStyle = '#ffcf60'
  c.lineWidth = 2.5
  c.save()
  c.translate(27, h - 54)
  c.stroke(new Path2D('M0 9H9V0H18V9H27V18H18V27H9V18H0Z'))
  c.fillRect(12, 3, 3, 21)
  c.fillRect(3, 12, 21, 3)
  c.translate(195, 1)
  c.stroke(new Path2D('M0 0H25Q25 22 12 27Q0 22 0 0Z'))
  c.fill(new Path2D('M4 4H21Q21 17 12 23Q4 17 4 4Z'))
  c.restore()
  number('100', 76, h - 55)
  number('80', 284, h - 55)
  const seconds = Math.floor(time) % 6000
  number(Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'), w / 2 - 33, h - 55)
  if (gun.ammo <= 5) c.fillStyle = '#ff9060'
  number(String(gun.ammo).padStart(2, '0'), w - 169, h - 57)
  c.fillRect(w - 112, h - 57, 3, 28)
  c.font = 'bold 38px monospace'
  c.fillText('∞', w - 57, h - 33)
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
  if (gun.reloadAge >= 0) {
    c.fillText('RELOADING', w - 26, h - 89)
    c.fillRect(w - 168, h - 81, 142 * gun.reloadFraction, 3)
  } else if (!gun.ammo) c.fillText('R   RELOAD', w - 26, h - 89)
  c.textAlign = 'left'
}
