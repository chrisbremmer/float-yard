// Run the same two-tab flow as the local artifact preview. Both tabs share a
// storage partition for BroadcastChannel, with separate session storage.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

const url = process.env.BASE_URL || 'http://localhost:5173'
await mkdir('test-results', { recursive: true })
const browser = await chromium.launch({
  channel: process.env.CHANNEL,
  args: [
    '--enable-unsafe-swiftshader',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
  ],
})
const errors = []
try {
  const context = await browser.newContext({ viewport: { width: 960, height: 720 } })
  const host = await context.newPage()
  const guest = await context.newPage()
  const pages = [host, guest]
  for (const page of pages) {
    page.setDefaultTimeout(12000)
    page.on('pageerror', (err) => errors.push(err.message))
  }
  // Listen passively to the same messages delivered to the guest. Drive the
  // match with keyboard and mouse input only, without touching game state.
  await guest.addInitScript(() => {
    window.phases = new Set()
    window.eventsSeen = []
    window.BroadcastChannel = class extends BroadcastChannel {
      constructor(name) {
        super(name)
        this.addEventListener('message', ({ data }) => {
          const state = data.presence?.duel?.state
          if (!state) return
          window.matchState = state
          window.phases.add(state.phase)
          window.eventsSeen.push(...state.events)
        })
      }
    }
  })
  const phase = (status) =>
    Promise.all(
      pages.map((page) =>
        page.waitForFunction((value) => document.body.dataset.phase === value, status, { polling: 30 }),
      ),
    )
  const ready = async () => {
    await host.locator('#ready').click()
    await guest.locator('#ready').click()
    await phase('live')
    await guest.waitForFunction(() => window.matchState?.phase === 'live')
  }
  await Promise.all(pages.map((page) => page.goto(url)))
  await host.locator('#host').click()
  await host.locator('#code').waitFor()
  const code = (await host.locator('#code').innerText()).replace(/\s/g, '')
  assert.match(code, /^\d{6}$/)
  const join = async () => {
    await guest.locator('#room').fill(code)
    await guest.locator('#join').click()
    await phase('waiting')
    await ready()
  }
  await join()
  assert.ok(await guest.evaluate(() => window.phases.has('countdown')))
  await guest.screenshot({ path: 'test-results/duel-live.png' })
  await host.keyboard.down('w')
  try {
    await guest.waitForFunction(() => Math.abs(window.matchState.players[0].p.vx) > 1)
  } finally {
    await host.keyboard.up('w')
  }
  await host.keyboard.press('f')
  await guest.waitForFunction(() => window.eventsSeen.some((e) => e.type === 'shot' && e.seat === 0))
  await host.keyboard.press('r')
  await guest.waitForFunction(() => window.eventsSeen.some((e) => e.type === 'reload' && e.seat === 0))
  await host.screenshot({ path: 'test-results/duel-host.png' })

  // Move the guest past cover, wait for friction to settle, then line up
  // the idle host using the guest's last observed snapshot.
  await guest.bringToFront()
  await guest.locator('#view').click()
  await guest.waitForFunction(
    () => document.pointerLockElement || document.querySelector('#view').style.cursor === 'grab',
  )
  for (let point = 1; point <= 5; point++) {
    await phase('live')
    await guest.waitForFunction(() => window.matchState.phase === 'live')
    const { x, z } = await guest.evaluate(() => window.matchState.players[1].p)
    const strafe = x > 0 ? 'a' : 'd'
    await guest.keyboard.down(strafe)
    try {
      await guest.waitForFunction((start) => window.matchState.players[1].p.z - start > 2.6, z)
    } finally {
      await guest.keyboard.up(strafe)
    }
    await guest.waitForFunction(() => Math.abs(window.matchState.players[1].p.vz) < 0.01)
    await guest.evaluate(() => {
      const [target, shooter] = window.matchState.players.map((f) => f.p)
      const desired = Math.atan2(shooter.x - target.x, shooter.z - target.z)
      const sensitivity = 0.002
      document.dispatchEvent(
        new MouseEvent('mousemove', {
          movementX: Math.round((shooter.yaw - desired) / sensitivity),
          movementY: Math.round(shooter.pitch / sensitivity),
          buttons: 1,
        }),
      )
    })
    await guest.waitForFunction(() => {
      const [target, shooter] = window.matchState.players.map((f) => f.p)
      return Math.abs(shooter.yaw - Math.atan2(shooter.x - target.x, shooter.z - target.z)) < 0.002
    })
    if (point === 1) await guest.screenshot({ path: 'test-results/duel-aim.png' })
    await guest.keyboard.press('f')
    await guest.waitForFunction((n) => window.matchState.score[1] === n, point)
    console.log('Guest point', point)
  }
  await phase('over')
  await guest.screenshot({ path: 'test-results/duel-over.png' })
  assert.deepEqual(await guest.evaluate(() => window.matchState.score), [0, 5])
  await ready()
  assert.deepEqual(await guest.evaluate(() => window.matchState.score), [0, 0])
  await guest.evaluate(() => document.exitPointerLock())
  await guest.locator('#leave').click()
  await host.waitForFunction(() => document.body.dataset.phase === 'waiting')
  await join()
  assert.deepEqual(errors, [])
  console.log('Two tabs passed: room, movement, fire, reload, five points, rematch and rejoin')
} finally {
  await browser.close()
}
