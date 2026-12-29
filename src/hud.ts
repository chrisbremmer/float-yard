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
export function drawHUD(time: number, yaw: number, active: boolean, dragMode: boolean) {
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
  for (const [x, y] of [
    [-63, 20],
    [45, -26],
  ]) {
    c.beginPath()
    c.arc(
      100 + x * Math.cos(yaw) - y * Math.sin(yaw),
      100 + y * Math.cos(yaw) + x * Math.sin(yaw),
      2.1,
      0,
      2 * Math.PI,
    )
    c.fill()
  }
  c.fillStyle = '#a2ff43'
  for (const i of [-1, 1]) {
    c.fillRect(w / 2 - 1.5, h / 2 + i * 14 - 5.5, 3, 11)
    c.fillRect(w / 2 + i * 14 - 5.5, h / 2 - 1.5, 11, 3)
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
  const seconds = 146 - (Math.floor(time) % 147)
  number(Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'), w / 2 - 33, h - 55)
  number('22', w - 169, h - 57)
  c.fillRect(w - 112, h - 57, 3, 28)
  number('72', w - 63, h - 57)
  c.font = 'bold 20px monospace'
  c.fillStyle = '#ffe97e'
  if (time < 8) c.fillText('[Night Wharf] Gravity 400', 24, h - 113)
  if (dragMode && time < 8) c.fillText('Drag to look', 24, h - 142)
  if (active && time < 5) c.fillText('WASD move   SPACE jump   R reset   H help', 24, h - 85)
}
