import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
await mkdir('test-results', { recursive: true })
const browser = await chromium.launch({ channel: process.env.CHANNEL, args: ['--enable-unsafe-swiftshader'] })
try {
  const opening = { width: 1448, height: 1086 }
  const page = await browser.newPage({ viewport: opening })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(process.argv[2] || 'http://localhost:5173')
  const snap = async (name) => page.screenshot({ path: 'test-results/' + name + '.png' })
  const start = await snap('opening')
  await page.setViewportSize({ width: 1280, height: 720 })
  await snap('wide')
  await page.keyboard.press('h')
  assert(await page.locator('aside').isVisible())
  await page.keyboard.press('h')
  await page.mouse.click(400, 340)
  await page.waitForFunction(
    () =>
      document.pointerLockElement?.id === 'view' || document.querySelector('#view').style.cursor === 'grab',
  )
  const lock = await page.evaluate(() => !!document.pointerLockElement)
  if (process.env.CHANNEL === 'chrome') assert(lock)
  await page.keyboard.down('w')
  await page.waitForTimeout(2250)
  await page.keyboard.up('w')
  await snap('floor')
  if (!lock) await page.mouse.down()
  await page.mouse.move(750, 220, { steps: 5 })
  if (!lock) await page.mouse.up()
  await page.keyboard.down('Space')
  await page.waitForTimeout(490)
  await page.keyboard.up('Space')
  await snap('jump')
  await page.keyboard.press('Backspace')
  await page.setViewportSize(opening)
  await page.waitForTimeout(250)
  const reset = await snap('reset')
  // Browser GPU compositing can differ slightly on the next paint.
  const delta = await page.evaluate(
    async (frames) => {
      const pixels = await Promise.all(
        frames.map(async (f) => {
          const img = new Image()
          img.src = 'data:image/png;base64,' + f
          await img.decode()
          const c = document.createElement('canvas')
          c.width = img.width
          c.height = img.height
          const ctx = c.getContext('2d')
          ctx.drawImage(img, 0, 0)
          return ctx.getImageData(0, 0, c.width, c.height).data
        }),
      )
      return pixels[0].reduce((n, x, i) => n + Math.abs(x - pixels[1][i]), 0) / pixels[0].length
    },
    [start, reset].map((b) => b.toString('base64')),
  )
  assert(delta < 1, 'R should restore the opening shot, delta=' + delta)
  assert.deepEqual(errors, [])
  console.log('Browser pass:', lock ? 'locked pointer' : 'drag fallback', 'reset delta', delta)
} finally {
  await browser.close()
}
