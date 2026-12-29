// Draw every lobby and duel HUD state over the real yard with a made-up session.
// Usage, with Vite running: node tests/lobby-shot.mjs [url]
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

const url = process.argv[2] || 'http://localhost:5173/'
const only = process.env.ONLY
await mkdir('test-results/ui', { recursive: true })
const browser = await chromium.launch({ channel: process.env.CHANNEL, args: ['--enable-unsafe-swiftshader'] })
const harness = `
import * as T from 'three'
import { yard } from '/src/yard.ts'
import { panorama } from '/src/sky.ts'
import { createWeapon, poseWeapon } from '/src/weapon.ts'
import { spawn } from '/src/move.ts'
import { Rifle } from '/src/rifle.ts'
import { createLobby } from '/src/lobby.ts'
import { drawDuelHUD, drawHUD, newScore, resizeHUD } from '/src/hud.ts'
const r = new T.WebGLRenderer({ canvas: document.querySelector('#view'), antialias: true, preserveDrawingBuffer: true })
r.setSize(innerWidth, innerHeight, false)
r.autoClear = false
const scene = new T.Scene(), arms = new T.Scene(), sky = panorama(), gun = createWeapon()
const player = spawn()
scene.add(sky, yard()); arms.add(gun)
const cam = new T.PerspectiveCamera(62.2, innerWidth / innerHeight, 0.04, 170)
const hands = new T.PerspectiveCamera(60, innerWidth / innerHeight, 0.01, 10)
cam.position.set(0, 7.6, 0); cam.rotation.set(player.pitch, 0, 0, 'YXZ'); sky.position.copy(cam.position)
poseWeapon(gun, 0, 0, 0, -1, 0, 0)
r.clear(); r.render(scene, cam); r.clearDepth(); r.render(arms, hands)
resizeHUD()
window.calls = []
const lobby = createLobby({
  host: (g) => calls.push(['host', g]), join: (c) => calls.push(['join', c]),
  ready: () => calls.push(['ready']), leave: () => calls.push(['leave']),
})
window.draw = ({ lobby: l = {}, session: s, view: v = {}, ammo = 24, reload }) => {
  const rifle = new Rifle()
  rifle.ammo = ammo
  if (reload) rifle.reloadAge = reload
  const session = s && {
    seat: 1, code: '482913', gravity: 400, link: 'up', message: '', phase: 'live', remaining: 0,
    score: [2, 3], hp: [100, 100], ready: [false, false], rivalAway: false, ping: 118, rate: 14.6,
    player, gun: rifle, ...s,
  }
  lobby.show({ online: 'yes', note: '', yards: [], session: session ?? null, captured: false, ...l })
  if (session)
    drawDuelHUD(10, session, {
      active: true, dragMode: false, lastHit: -9, lastHurt: -9, hurtAngle: 0, feed: [],
      rivalVisible: null, notice: '', until: -1, ...v,
    })
  else drawHUD(0, player, false, false, rifle, [], newScore())
}
window.loaded = true
`
const yards = [
  { code: '482913', gravity: 400, players: 1, mine: false },
  { code: '107755', gravity: 800, players: 2, mine: false },
  { code: '660204', gravity: 700, players: 1, mine: true },
]
const out = { captured: true }
const states = {
  empty: {},
  yards: { lobby: { yards } },
  offline: { lobby: { online: 'no' } },
  connecting: { lobby: { online: 'connecting' } },
  hosting: { session: { phase: 'waiting', link: 'waiting', score: [0, 0] } },
  ready: { session: { phase: 'waiting', score: [0, 0], ready: [true, false] } },
  joinfail: { session: { link: 'closed', phase: 'waiting', message: 'Yard not found. Check the code.' } },
  countdown: { lobby: out, session: { phase: 'countdown', remaining: 2.4, score: [0, 0] } },
  live: {
    lobby: out,
    ammo: 4,
    session: { hp: [100, 19] },
    view: { lastHit: 9.95, lastHurt: 9.9, hurtAngle: 1.2, feed: ['RIVAL|YOU', 'YOU|RIVAL|head'], rivalVisible: { x: 6, z: -20 } },
  },
  point: {
    lobby: out,
    session: { phase: 'down', score: [2, 4] },
    view: { feed: ['YOU|RIVAL|head'], notice: 'POINT', until: 11, lastHit: 9.99 },
  },
  reload: { lobby: out, reload: 120, ammo: 9, session: {} },
  stalled: { lobby: out, session: { link: 'stalled', ping: 412, rate: 4 } },
  uncaptured: { session: {}, view: { active: false } },
  paused: { session: { phase: 'paused', rivalAway: true, message: 'They switched away. Waiting…' }, view: { active: false } },
  pausedlocked: { lobby: out, session: { phase: 'paused', rivalAway: true, message: 'They switched away. Waiting…' } },
  won: { lobby: out, session: { phase: 'over', score: [3, 5] }, view: { notice: 'YOU WIN', until: 99 } },
  over: { session: { phase: 'over', score: [3, 5], ready: [true, false] }, view: { notice: 'YOU WIN', until: 99, active: false } },
}
try {
  const errors = []
  const sizes = [[1024, 768], [1920, 1080], [2560, 1080], [720, 600], [360, 640]]
  await Promise.all(
    sizes.map(async ([width, height]) => {
      const page = await browser.newPage({ viewport: { width, height } })
      page.on('pageerror', (e) => errors.push(e.message))
      await page.route(url, async (route) => {
        const response = await route.fetch()
        const html = (await response.text()).replace(/<script type="module" src="\/src\/main[^>]*><\/script>/, '')
        await route.fulfill({ response, body: html })
      })
      await page.goto(url)
      // Served through Vite so that 'three' resolves.
      await page.route('**/src/ui-harness.ts*', async (route) => {
        const body = harness.replace("'three'", `'${new URL('/node_modules/three/build/three.module.js', url)}'`)
        await route.fulfill({ contentType: 'text/javascript', body })
      })
      await page.addScriptTag({ type: 'module', url: '/src/ui-harness.ts' })
      await page.waitForFunction(() => window.loaded)
      for (const [name, state] of Object.entries(states)) {
        if (only && !only.split(',').includes(name)) continue
        await page.evaluate((s) => window.draw(s), state)
        await page.screenshot({ path: `test-results/ui/${name}-${width}x${height}.png` })
        const box = await page.locator('#lobby').boundingBox()
        if (box) {
          assert.ok(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= height, name + ' panel fits')
          assert.ok(box.x + box.width < width / 2 || width < 700, name + ' panel leaves the middle clear')
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      }
      if (width === 1024) {
        // Real keys and clicks. Nothing typed here may reach the game.
        await page.evaluate((s) => {
          window.leaks = []
          window.addEventListener('keydown', (e) => window.leaks.push(e.code))
          window.draw(s)
        }, states.yards)
        await page.locator('#gravity').click()
        await page.locator('#host').click()
        await page.locator('#yards button').first().click()
        assert.ok(await page.locator('#yards button').nth(1).isDisabled())
        await page.locator('#room').click()
        await page.keyboard.type('12x34 567')
        await page.keyboard.press('Backspace')
        await page.keyboard.type('9')
        assert.equal(await page.locator('#room').inputValue(), '123459')
        await page.keyboard.press('Enter')
        await page.locator('#host').focus()
        await page.keyboard.press('Space')
        assert.deepEqual(await page.evaluate(() => window.leaks), [])
        await page.evaluate((s) => window.draw(s), { session: { phase: 'waiting', score: [0, 0] } })
        await page.locator('#ready').click()
        await page.keyboard.press('Space')
        await page.keyboard.press('w')
        await page.locator('#leave').click()
        assert.deepEqual(await page.evaluate(() => window.leaks), ['Space', 'KeyW'])
        assert.deepEqual(await page.evaluate(() => window.calls), [
          ['host', 700], ['join', '482913'], ['join', '123459'], ['host', 700], ['ready'], ['leave'],
        ])
      }
      await page.close()
    }),
  )
  assert.deepEqual(errors, [])
  console.log('Lobby and duel HUD drawn at', sizes.map((s) => s.join('x')).join(', '))
} finally {
  await browser.close()
}
