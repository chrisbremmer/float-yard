import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
await mkdir('test-results', { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  // Control only the clock and inputs. Read the drawn HUD, without exposing game state.
  await page.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.fillText
    window.lines = []
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (this.canvas.id === 'hud') window.lines.push(text)
      return original.call(this, text, ...args)
    }
    let next
    window.requestAnimationFrame = (cb) => {
      next = cb
      return 1
    }
    let time
    window.stepFrames = (n) => {
      time ??= performance.now()
      for (let i = 0; i < n; i++) {
        window.lines = []
        next((time += 1000 / 60))
      }
      return window.lines
    }
  })
  await page.goto(process.argv[2] || 'http://localhost:5173')
  async function advance(n) {
    let output
    while (n > 0) {
      const batch = Math.min(6, n)
      output = await page.evaluate((k) => window.stepFrames(k), batch)
      n -= batch
    }
    return output.join(' ')
  }
  const snap = (name) => page.screenshot({ path: 'test-results/' + name + '.png' })
  const turn = (x, y) =>
    page.evaluate(
      ([movementX, movementY]) =>
        document.dispatchEvent(new MouseEvent('mousemove', { movementX, movementY })),
      [x, y],
    )
  await page.mouse.click(512, 384)
  await page.waitForFunction(() => !!document.pointerLockElement, null, { polling: 20, timeout: 4000 })
  assert.doesNotMatch(await advance(2), /down/)
  await turn(37, -96)
  await snap('before')
  await page.mouse.down()
  const result = await advance(1)
  console.log('Tap', result)
  await page.mouse.up()
  await snap('fire')
  await advance(8)
  await snap('headshot')
  assert.match(result, /HEADSHOT/)
  await advance(20)
  await page.keyboard.press('r')
  await advance(38)
  await snap('reload')
  assert.match(await advance(29), /RELOADING/)
  await snap('insert')
  await advance(44)
  await snap('rack')
  assert.doesNotMatch(await advance(30), /RELOADING/)
  // Let recoil fully settle before each torso tap.
  await turn(-1, 11)
  for (let i = 0; i < 4; i++) {
    await page.mouse.down()
    const body = await advance(1)
    await page.mouse.up()
    console.log('Torso', body)
    if (i === 3) assert.match(body, /2 down.*TARGET DOWN/)
    await advance(31)
  }
  await turn(-140, 50)
  await page.mouse.down()
  await advance(36)
  await snap('burst')
  assert.match(await advance(140), /RELOAD/)
  await page.mouse.up()
  await page.keyboard.press('g')
  assert.match(await advance(2), /700/)
  await page.keyboard.press('g')
  assert.match(await advance(2), /800/)
  await page.keyboard.press('b')
  assert.match(await advance(2), /Manual/)
  await page.keyboard.press('m')
  assert.match(await advance(2), /Muted/)
  await page.keyboard.press('t')
  assert.match(await advance(2), /Jumper only/)
  assert.deepEqual(errors, [])
  console.log('Tap headshot, burst, reload, empty, gravity, hop, mute, targets passed')
} finally {
  await browser.close()
}
