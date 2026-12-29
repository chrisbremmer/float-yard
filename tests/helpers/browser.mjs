// Shared browser rig. Builds a frozen copy of the game, so edits during a run
// can't reload the page, and opens real Chrome tabs joined by the local room.
import { chromium } from 'playwright'
import { build } from 'vite'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { wallDistance } from '../../src/ballistics.ts'

export const shots = 'test-results'
const types = { '.html': 'text/html', '.js': 'text/javascript' }
const sensitivity = 0.002

// Only the test build carries this read-only window onto the running game.
const hook =
  '\nwindow.qa = { get session() { return session }, get duel() { return duel }, get player() { return player }, get rifle() { return rifle }, get stats() { return stats }, get active() { return active }, keys, renderer }\n'
const peephole = {
  name: 'peephole',
  transform: (code, id) => (id.endsWith('/src/main.ts') ? code + hook : undefined),
}

// Without a URL, builds and serves its own copy. A URL must be a Vite dev server,
// where the window is added on the way to the browser.
export async function serve(url) {
  if (url) return { url: new URL('/', url).href, close: async () => {} }
  const dir = await mkdtemp(join(tmpdir(), 'float-yard-'))
  await build({ base: './', logLevel: 'error', plugins: [peephole], build: { outDir: dir, emptyOutDir: true, chunkSizeWarningLimit: 5000 } })
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname
    try {
      const body = await readFile(join(dir, path === '/' ? 'index.html' : path))
      res.writeHead(200, { 'content-type': types[extname(path)] ?? 'text/html' }).end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return {
    url: `http://localhost:${server.address().port}/`,
    async close() {
      server.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

export async function open(url, { viewport = { width: 1024, height: 768 } } = {}) {
  await mkdir(shots, { recursive: true })
  const browser = await chromium.launch({
    channel: process.env.CHANNEL || 'chrome',
    args: [
      '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  })
  const context = await browser.newContext({ viewport })
  const errors = []
  await context.route(/\/src\/main\.ts/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: (await response.text()) + hook })
  })
  await context.addInitScript(() => {
    // Cutting the wire: a tab stops hearing and being heard.
    window.cut = false
    const Real = window.BroadcastChannel
    window.BroadcastChannel = class extends Real {
      postMessage(data) {
        if (!window.cut) super.postMessage(data)
      }
      set onmessage(fn) {
        super.onmessage = (e) => window.cut || fn(e)
      }
    }
    window.hud = []
    const fill = CanvasRenderingContext2D.prototype.fillText
    const clear = CanvasRenderingContext2D.prototype.clearRect
    CanvasRenderingContext2D.prototype.clearRect = function (...a) {
      if (this.canvas.id === 'hud') window.hud = []
      return clear.apply(this, a)
    }
    CanvasRenderingContext2D.prototype.fillText = function (text, ...a) {
      if (this.canvas.id === 'hud') window.hud.push(text)
      return fill.call(this, text, ...a)
    }
    // Frame times and how far the drawn rival moves in each one.
    window.frames = []
    window.leaps = []
    window.hitLog = []
    let tally = null,
      liveAt = 0,
      hp = ''
    let last = 0,
      was = null
    const watch = (now) => {
      if (last && window.frames.length < 40000) window.frames.push(now - last)
      const s = window.qa?.session,
        r = s?.rival()
      if (s) {
        if (s.phase !== 'live') liveAt = now
        const d = window.qa.duel?.tally
        const t = d && [d.predicted, d.agreed, d.late].join('/')
        const h = s.hp.join('-') + s.phase[0]
        if ((t && t !== tally) || h !== hp) window.hitLog.push(`${Math.round(now) % 100000}:${t}:${h}`)
        tally = t
        hp = h
      }
      if (r && was && !r.dead && was.epoch === s.snap?.epoch && s.phase === 'live') {
        const dt = Math.max(1, now - last) / 1000
        window.leaps.push([Math.hypot(r.x - was.x, r.z - was.z), dt, Math.hypot(r.vx, r.vz), (now - liveAt) / 1000])
      }
      was = r ? { x: r.x, z: r.z, epoch: s.snap?.epoch } : null
      last = now
      requestAnimationFrame(watch)
    }
    requestAnimationFrame(watch)
  })
  const first = await context.newPage()
  const opener = await browser.newBrowserCDPSession()
  const probe = await context.newCDPSession(first)
  const { browserContextId } = (await probe.send('Target.getTargetInfo')).targetInfo
  const tab = async (name, query = '') => {
    // Pointer lock belongs to the front tab, so give every player a window.
    const opened = context.waitForEvent('page')
    await opener.send('Target.createTarget', { url: 'about:blank', newWindow: true, browserContextId })
    const page = await opened
    await page.setViewportSize(viewport)
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => errors.push(name + ': ' + e.message))
    page.on('console', (m) => m.type() === 'error' && errors.push(name + ': ' + m.text()))
    await page.goto(url + query)
    await page.waitForFunction(() => window.qa)
    return new Player(name, page)
  }
  return { browser, context, errors, tab }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export async function until(what, test, ms = 8000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await test()
    if (value) return value
    if (Date.now() > end) throw Error('Timed out: ' + what)
    await sleep(25)
  }
}

export class Player {
  constructor(name, page) {
    this.name = name
    this.page = page
    this.down = new Set()
  }
  // One consistent look at what this player sees.
  see() {
    return this.page.evaluate(() => {
      const s = window.qa.session,
        p = window.qa.player,
        d = window.qa.duel
      const base = {
        phase: document.body.dataset.phase,
        me: { x: p.x, y: p.y, z: p.z, vx: p.vx, vz: p.vz, vy: p.vy, eye: p.eye, duck: p.duck, ground: p.ground, yaw: p.yaw, pitch: p.pitch },
        locked: !!document.pointerLockElement,
        hud: window.hud.join(' | '),
      }
      if (!s) return base
      return {
        ...base,
        live: s.phase,
        epoch: s.snap?.epoch,
        seat: s.seat,
        code: s.code,
        link: s.link,
        message: s.message,
        ping: s.ping,
        rate: s.rate,
        score: [...s.score],
        hp: [...s.hp],
        ready: [...s.ready],
        ammo: s.gun.ammo,
        reload: s.gun.reloadAge,
        fired: s.gun.fired,
        rival: s.rival(),
        dead: d.dead,
        tally: { ...d.tally },
        stats: { ...s.stats },
      }
    })
  }
  async key(k, on) {
    if (on === this.down.has(k)) return
    if (on) {
      this.down.add(k)
      await this.page.keyboard.down(k)
    } else {
      this.down.delete(k)
      await this.page.keyboard.up(k)
    }
  }
  async release() {
    for (const k of [...this.down]) await this.key(k, false)
  }
  snap(name) {
    return this.page.screenshot({ path: `${shots}/${name}.png` })
  }
  phase(p, ms) {
    return until(`${this.name} ${p}`, async () => (await this.see()).phase === p, ms)
  }
  async live(ms = 12000) {
    await until(this.name + ' live', async () => (await this.see()).live === 'live', ms)
  }
  // Turn with real mouse motion while the pointer is locked.
  async turn(dx, dy) {
    this.at ??= { x: 500, y: 380 }
    while (dx || dy) {
      const x = Math.max(-300, Math.min(300, dx)),
        y = Math.max(-200, Math.min(200, dy))
      this.at.x += x
      this.at.y += y
      await this.page.mouse.move(this.at.x, this.at.y)
      dx -= x
      dy -= y
    }
  }
  // Pixels needed to put the drawn rival's head or chest under the crosshair.
  async aim(part = 'head') {
    const s = await this.see()
    if (!s.rival) return null
    const { me, rival } = s
    // The head sits a little ahead of the body.
    const ahead = part === 'head' ? 0.21 : 0.07
    const x = rival.x - Math.sin(rival.yaw) * ahead - me.x,
      z = rival.z - Math.cos(rival.yaw) * ahead - me.z
    const y = rival.y + (part === 'head' ? rival.eye : rival.eye * 0.68) - (me.y + me.eye)
    const yaw = Math.atan2(-x, -z),
      pitch = Math.atan2(y, Math.hypot(x, z))
    const off = Math.atan2(Math.sin(me.yaw - yaw), Math.cos(me.yaw - yaw))
    await this.turn(Math.round(off / sensitivity), Math.round((me.pitch - pitch) / sensitivity))
    return Math.hypot(off, me.pitch - pitch)
  }
  async settle(part) {
    for (let i = 0; i < 5; i++) if ((await this.aim(part)) < 0.0025) return true
    return false
  }
  async tap() {
    const { fired } = await this.see()
    await this.page.mouse.down()
    await this.page.mouse.up()
    await until(this.name + ' fires', async () => (await this.see()).fired > fired || (await this.see()).fired === 0, 2000)
  }
}

export function clear(me, rival, height = 0.9) {
  const o = { x: me.x, y: me.y + me.eye, z: me.z }
  const v = { x: rival.x - o.x, y: rival.y + rival.eye * height - o.y, z: rival.z - o.z }
  const d = Math.hypot(v.x, v.y, v.z)
  return wallDistance(o, { x: v.x / d, y: v.y / d, z: v.z / d }) > d
}

export async function host(player, gravity = 400) {
  for (let g = 400; g !== gravity; g = g === 400 ? 700 : 800) await player.page.locator('#gravity').click()
  await player.page.locator('#host').click()
  return until('code', async () => {
    const s = await player.see()
    return s.link === 'waiting' && s.code
  })
}
export async function joinCode(player, code) {
  await player.page.locator('#room').fill(code)
  await player.page.locator('#join').click()
}
export async function ready(...players) {
  for (const p of players) {
    await until(p.name + ' ready button', () => p.page.locator('#ready').isEnabled())
    await p.page.locator('#ready').click()
  }
}
export async function capture(p) {
  if (!(await p.see()).locked) await p.page.mouse.click(600, 400)
  p.at = { x: 600, y: 400 }
  await until(p.name + ' pointer lock', async () => (await p.see()).locked, 3000)
}

// Step out from behind the pillar until there is a clear line to the rival.
export async function peek(p) {
  const s = await p.see()
  if (s.rival && clear(s.me, s.rival) && clear(s.me, s.rival, 0.3)) return
  await p.settle('body')
  await p.key('d', true)
  try {
    await until(p.name + ' sees rival', async () => {
      const s = await p.see()
      return s.rival && clear(s.me, s.rival) && clear(s.me, s.rival, 0.3)
    }, 3500)
    await sleep(90)
  } finally {
    await p.key('d', false)
  }
  await until(p.name + ' stops', async () => {
    const { me } = await p.see()
    return Math.hypot(me.vx, me.vz) < 0.05
  }, 2000)
}

// Win one round against a standing rival, honestly aimed.
export async function kill(p, part = 'head') {
  await p.live()
  await peek(p)
  const { epoch } = await p.see()
  for (let i = 0; i < 8; i++) {
    await p.settle(part)
    await p.tap()
    await sleep(part === 'head' ? 230 : 420)
    const s = await p.see()
    if (s.live !== 'live' || s.epoch !== epoch) return i + 1
  }
  throw Error(p.name + ' could not finish the round')
}

export const quantile = (list, q) => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) * q)] ?? NaN

// Named checks: a failure is reported and the script carries on where it can.
export function report(part) {
  const rows = []
  return {
    rows,
    ok(name, pass, detail = '') {
      rows.push({ name, pass: !!pass })
      console.log(`[${part}] ${pass ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : '  ' + detail}`)
    },
    note: (text) => console.log(`[${part}] ${text}`),
    async step(name, run) {
      try {
        const detail = await run()
        this.ok(name, detail !== false, typeof detail === 'string' ? detail : '')
      } catch (e) {
        this.ok(name, false, e.message.split('\n')[0])
      }
    },
    failed: () => rows.filter((r) => !r.pass).length,
  }
}
