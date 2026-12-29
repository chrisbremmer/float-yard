// Draw every lobby and duel HUD state over the real yard with a made-up session.
// Usage, with Vite running: node tests/lobby-shot.mjs [url]
// ONLY=live,over draws just those. OUT=dir says where pictures go. Every state
// is drawn from the guest's seat, and again as the host in the 1280x720 window.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

const url = process.argv[2] || 'http://localhost:5173/'
const only = process.env.ONLY
const out = process.env.OUT || 'test-results/ui'
await mkdir(out, { recursive: true })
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
// Where every line of HUD text lands, in canvas pixels.
const fill = CanvasRenderingContext2D.prototype.fillText
window.words = []
CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
  const m = this.getTransform(), box = this.measureText(text)
  words.push({ text, size: parseFloat(this.font.match(/[\\d.]+px/)[0]) * m.a / devicePixelRatio,
    left: (x - box.actualBoundingBoxLeft) * m.a + m.e, right: (x + box.actualBoundingBoxRight) * m.a + m.e,
    top: (y - box.actualBoundingBoxAscent) * m.d + m.f, bottom: (y + box.actualBoundingBoxDescent) * m.d + m.f })
  fill.call(this, text, x, y)
}
window.calls = []
const lobby = createLobby({
  host: (g) => calls.push(['host', g]), join: (c) => calls.push(['join', c]),
  ready: () => calls.push(['ready']), leave: () => calls.push(['leave']),
})
window.draw = ({ lobby: l = {}, session: s, view: v = {}, ammo = 24, reload }) => {
  words.length = 0
  const rifle = new Rifle()
  rifle.ammo = ammo
  if (reload) rifle.reloadAge = reload
  const session = s && Object.assign(window.game ??= {}, {
    seat: 1, code: '482913', gravity: 400, link: 'up', message: '', phase: 'live', remaining: 0,
    score: [2, 3], hp: [100, 100], ready: [false, false], rivalAway: false, ping: 118, rate: 14.6,
    player, gun: rifle, ...s,
  })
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
// What main.ts passes while the mouse is caught, and while it is free.
const held = { captured: true }
const free = { active: false }
const friend = (text, extra) => ({ message: text, ...extra })
const states = {
  empty: {},
  yards: { lobby: { yards } },
  offline: { lobby: { online: 'no', note: 'Open the shared Claude Artifact to play online.' } },
  connecting: { lobby: { online: 'connecting' } },
  hosting: { seat: 0, session: { phase: 'waiting', link: 'waiting', score: [0, 0] }, view: free },
  joining: { session: { phase: 'waiting', link: 'joining', score: [0, 0], message: 'Joining…' }, view: free },
  joinfail: { session: { link: 'closed', phase: 'waiting', score: [0, 0], message: 'No yard with that code.' }, view: free },
  seated: { session: { phase: 'waiting', score: [0, 0] }, view: free },
  theyready: { session: { phase: 'waiting', score: [0, 0], ready: 'them' }, view: free },
  iready: { session: { phase: 'waiting', score: [0, 0], ready: 'me' } },
  countdown: { lobby: held, session: { phase: 'countdown', remaining: 2.4, score: [0, 0] } },
  countfree: { session: { phase: 'countdown', remaining: 2.4, score: [2, 3] }, view: free },
  opening: { lobby: held, session: { score: [0, 0] } },
  live: {
    lobby: held,
    ammo: 4,
    session: { hp: 'low' },
    view: { lastHit: 9.95, lastHurt: 9.9, hurtAngle: 1.2, feed: ['RIVAL|YOU', 'YOU|RIVAL|head'], rivalVisible: { x: 6, z: -20 } },
  },
  empty_gun: { lobby: held, ammo: 0, session: {} },
  reload: { lobby: held, reload: 120, ammo: 9, session: {} },
  uncaptured: { session: {}, view: free },
  death: { lobby: held, session: { phase: 'down', hp: 'dead' }, view: { feed: ['RIVAL|YOU|head'], lastHurt: 9.8 } },
  point: {
    lobby: held,
    session: { phase: 'down', score: 'ahead' },
    view: { feed: ['YOU|RIVAL|head'], notice: 'Your point', until: 11, lastHit: 9.99 },
  },
  trade: { lobby: held, session: { phase: 'down' }, view: { feed: ['YOU|RIVAL', 'RIVAL|YOU'], notice: 'Trade. Point replayed', until: 11 } },
  matchpoint: { lobby: held, session: { score: 'ahead' } },
  matchcount: { lobby: held, session: { phase: 'countdown', remaining: 1.2, score: 'behind' } },
  decider: { lobby: held, session: { score: [4, 4] } },
  paused: { session: friend('The host is in another window. Paused.', { phase: 'paused', rivalAway: true }), view: free },
  pausedlocked: { lobby: held, session: friend('Your friend left. Holding the seat…', { phase: 'paused', link: 'stalled', ping: 900, rate: 0 }) },
  stalled: { lobby: held, session: friend('The host left. Waiting for them to return…', { link: 'stalled', ping: 412, rate: 4 }) },
  disconnected: { session: friend('The host left.', { link: 'closed' }), view: free },
  won: { session: { phase: 'over', score: 'won' }, view: free },
  lost: { session: { phase: 'over', score: 'lost' }, view: free },
  rematch: { session: { phase: 'over', score: 'won', ready: 'them' }, view: free },
  iwant: { session: { phase: 'over', score: 'lost', ready: 'me' } },
}
// Fill in the words above for one seat.
const words = {
  ahead: [4, 2], behind: [2, 4], won: [5, 3], lost: [3, 5],
  me: [true, false], them: [false, true], low: [19, 100], dead: [0, 100],
}
function seen(state, seat) {
  if (!state.session) return state
  const session = { seat, ...state.session }
  for (const key of ['score', 'ready', 'hp']) {
    const pair = words[session[key]]
    if (pair) session[key] = seat ? [pair[1], pair[0]] : pair
  }
  return { ...state, session }
}
try {
  const errors = []
  const sizes = [[1024, 768], [800, 600], [1280, 720], [1920, 1080], [2560, 1080], [1440, 900, 2], [360, 640]]
  await Promise.all(
    sizes.map(async ([width, height, deviceScaleFactor = 1]) => {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor })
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
        if (width === 1280 && state.session) {
          await page.evaluate((s) => window.draw(s), seen(state, 0))
          await page.screenshot({ path: `${out}/${name}-host-${width}x${height}.png` })
        }
        // Play the whole match first, so the result has points to list.
        if (name === 'won')
          for (const score of [[0, 0], [0, 1], [1, 1], [1, 2], [1, 3], [2, 3], [3, 3], [3, 4]])
            await page.evaluate((s) => window.draw(s), { session: { score } })
        await page.evaluate((s) => window.draw(s), seen(state, state.seat ?? 1))
        if (name === 'won') assert.match(await page.locator('#seats').innerText(), /Points W L W W L L W W/)
        await page.screenshot({ path: `${out}/${name}-${width}x${height}.png` })
        const bad = await page.evaluate(() => {
          const { width: w, height: h } = document.querySelector('#hud')
          const r = 0.1 * h // clear of the crosshair at its widest while running
          return words.filter((t) => t.left < 0 || t.right > w || t.top < 0 || t.bottom > h ||
            (t.right > w / 2 - r && t.left < w / 2 + r && t.bottom > h / 2 - r && t.top < h / 2 + r)).map((t) => t.text)
        })
        assert.deepEqual(bad, [], `${name} text stays on screen and off the crosshair at ${width}x${height}`)
        if (state.session && width >= 800)
          assert.ok(await page.evaluate(() => words.every((t) => t.size >= 15)), name + ' text is large enough')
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
        // By keyboard alone: hosting hides the button you pressed, and Tab
        // still leads to the next one. Space goes to the game in between.
        await page.evaluate((s) => window.draw(s), states.yards)
        await page.locator('#host').focus()
        await page.keyboard.press('Enter')
        await page.evaluate((s) => window.draw(s), { session: { phase: 'waiting', score: [0, 0] } })
        assert.equal(await page.evaluate(() => document.activeElement.id), 'lobby')
        await page.keyboard.press('Space')
        assert.equal(await page.evaluate(() => window.leaks.at(-1)), 'Space')
        await page.keyboard.press('Tab')
        assert.equal(await page.evaluate(() => document.activeElement.id), 'ready')
      }
      await page.close()
    }),
  )
  assert.deepEqual(errors, [])
  console.log('Lobby and duel HUD drawn at', sizes.map((s) => s.join('x')).join(', '))
} finally {
  await browser.close()
}
