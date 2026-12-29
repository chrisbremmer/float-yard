// Two real Chrome tabs play each other over the local stand-in for the room.
// node --experimental-strip-types tests/duel-browser.mjs [flow|combat|seats|controls|links|rough] [url]
// No part runs all of them. No URL tests a fresh build of its own.
import { spawn } from 'node:child_process'
import { capture, clear, host, joinCode, kill, open, peek, quantile, ready, report, serve, sleep, until } from './helpers/browser.mjs'

const parts = { flow, combat, seats, controls, links, rough }
const args = process.argv.slice(2)
const url = args.find((a) => a.startsWith('http'))
const part = args.find((a) => a !== url)
if (!part) {
  const codes = await Promise.all(
    Object.keys(parts).map(
      (name) =>
        new Promise((done) =>
          spawn(process.execPath, [...process.execArgv, '--experimental-strip-types', process.argv[1], name, ...(url ? [url] : [])], {
            stdio: 'inherit',
          }).on('exit', done),
        ),
    ),
  )
  process.exit(codes.some(Boolean) ? 1 : 0)
}
if (!parts[part]) throw Error('Unknown part ' + part)
const r = report(part)
const site = await serve(url)
const rig = await open(site.url)
const began = Date.now()
try {
  await parts[part]()
} catch (e) {
  r.ok('completed', false, e.message)
} finally {
  for (const e of rig.errors) r.ok('no page errors', false, e)
  await rig.browser.close()
  await site.close()
  r.note(`${r.rows.length - r.failed()} passed, ${r.failed()} failed in ${Math.round((Date.now() - began) / 1000)} s`)
}
process.exit(r.failed() ? 1 : 0)

async function pair(query, gravity) {
  const h = await rig.tab('host', query),
    g = await rig.tab('guest', query)
  const code = await host(h, gravity)
  await joinCode(g, code)
  await until('guest seated', async () => (await g.see()).link === 'up')
  await until('host sees guest', async () => (await h.see()).link === 'up')
  return { h, g, code }
}
async function agree(a, b, key) {
  await until(key + ' agrees', async () => {
    const [x, y] = await Promise.all([a.see(), b.see()])
    return JSON.stringify(x[key]) === JSON.stringify(y[key])
  }, 2500)
}

// Keys and settings around a duel, on a Mac and on Windows.
async function controls() {
  const { h, g } = await pair('')
  await ready(h)
  await ready(g)
  await Promise.all([h.live(), g.live()])
  await capture(g)
  const speed = async (p) => {
    const { me } = await p.see()
    return Math.hypot(me.vx, me.vz)
  }
  await r.step('a key held while the mouse is freed keeps working, then lets go', async () => {
    await g.key('s', true)
    await sleep(200)
    await g.page.evaluate(() => document.exitPointerLock())
    await until('unlocked', async () => !(await g.see()).locked)
    await g.key('s', false)
    await g.key('d', true)
    await sleep(100)
    await capture(g)
    await g.page.evaluate(() => document.exitPointerLock())
    await until('unlocked again', async () => !(await g.see()).locked)
    await sleep(150)
    const moving = await speed(g)
    await g.key('d', false)
    await sleep(500)
    const after = await speed(g)
    if (moving < 1 || after > 0.05) throw Error(`moving ${moving}, after release ${after}`)
  })
  await r.step('Ctrl+R in a duel does not refresh', async () => {
    const stopped = await g.page.evaluate(
      () => !window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', ctrlKey: true, cancelable: true })),
    )
    if (!stopped) throw Error('not prevented')
  })
  await r.step('Ctrl crouches on a Mac only', async () => {
    const eye = async (p) => {
      await p.key('Control', true)
      await sleep(500)
      const { me } = await p.see()
      await p.key('Control', false)
      await sleep(500)
      return me.eye
    }
    const page = g.page
    const real = await page.evaluate(() => /Mac/.test(navigator.platform))
    const here = await eye(g)
    if (real !== here < 0.95) throw Error(`mac ${real}, eye ${here}`)
    await h.page.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'Win32' }))
    await h.page.reload()
    await until('host back', async () => (await h.see()).link === 'up', 15000)
    await ready(h)
    await ready(g)
    await h.live()
    const windows = await eye(h)
    if (windows < 0.95) throw Error('crouched on Windows')
    return `eye ${here} here, ${windows} as Windows`
  })
  await r.step('sensitivity and volume survive a refresh', async () => {
    const saved = () => h.page.evaluate(() => localStorage.getItem('float-yard-settings'))
    for (const k of [']', ']', '-']) await h.page.keyboard.press(k)
    const before = await saved()
    await h.page.reload()
    await sleep(800)
    await h.page.keyboard.press(']')
    const [a, b] = [before, await saved()].map((x) => JSON.parse(x))
    if (!(a.sensitivity > 0.002 && b.sensitivity > a.sensitivity && a.volume < 0.7 && b.volume === a.volume)) throw Error(`${before} then ${JSON.stringify(b)}`)
  })
}

// Lobby to rematch, the way two friends would go through it.
async function flow() {
  const h = await rig.tab('host', '?delay=30&jitter=8&loss=1')
  const g = await rig.tab('guest', '?delay=30&jitter=8&loss=1')
  await sleep(500)
  await h.snap('lobby-browse')
  const code = await host(h)
  await r.step('guest joins from the yard list', async () => {
    const row = g.page.locator('#yards button')
    await row.waitFor()
    await g.snap('lobby-list')
    await row.click()
    await until('seated', async () => (await g.see()).link === 'up')
    return code
  })
  await r.step('one ready does not start', async () => {
    await ready(h)
    await sleep(900)
    return (await h.see()).phase === 'waiting' && (await g.see()).phase === 'waiting'
  })
  await g.snap('lobby-ready')
  await ready(g)
  await r.step('countdown on both, movement locked', async () => {
    await Promise.all([h.phase('countdown'), g.phase('countdown')])
    const a = (await g.see()).me
    await g.key('w', true)
    await sleep(500)
    const b = (await g.see()).me
    await g.key('w', false)
    await g.snap('duel-countdown')
    return Math.hypot(a.x - b.x, a.z - b.z) < 0.001
  })
  const start = async (p) => (await p.live(), Date.now())
  const [a, b] = await Promise.all([start(h), start(g)])
  r.ok('both go live together', Math.abs(a - b) < 150, `${Math.abs(a - b)} ms apart`)
  await Promise.all([capture(h), capture(g)])
  await r.step('walking, jumping and crouching reach the other side', async () => {
    await peek(g)
    await h.settle('body')
    await g.snap('rival-standing')
    await g.settle('body')
    const floor = (await g.see()).me.y
    await g.key('Space', true)
    await until('airborne rival', async () => (await h.see()).rival.y > floor + 0.6, 3000)
    await h.snap('rival-airborne')
    await g.key('Space', false)
    await until('landed rival', async () => (await h.see()).rival.ground, 4000)
    await g.key('c', true)
    await until('crouched rival', async () => (await h.see()).rival.eye < 0.9, 3000)
    await sleep(150)
    await h.settle('body')
    await h.snap('rival-crouched')
    await g.key('c', false)
  })
  await r.step('rapid direction changes track to the same place', async () => {
    let running = 0
    for (let i = 0; i < 10; i++) {
      const k = i % 2 ? 'a' : 'd'
      await g.key(k, true)
      await sleep(210)
      if (i === 4) {
        await h.settle('body')
        await h.snap('rival-running')
      }
      const { rival } = await h.see()
      running = Math.max(running, Math.hypot(rival.vx, rival.vz))
      await g.key(k, false)
    }
    await sleep(900)
    const [x, y] = [(await h.see()).rival, (await g.see()).me]
    const gap = Math.hypot(x.x - y.x, x.y - y.y, x.z - y.z)
    if (gap > 0.02 || running < 3) throw Error(`gap ${gap}, speed seen ${running}`)
    return `gap ${(gap * 1000).toFixed(1)} mm, repairs ${(await g.see()).stats.repairs}`
  })
  await r.step('Esc frees the mouse and the match carries on', async () => {
    await g.page.evaluate(() => document.exitPointerLock()) // Playwright keys never reach Chrome's own Esc handling
    await until('unlocked', async () => !(await g.see()).locked)
    await sleep(300)
    await g.snap('duel-unlocked')
    const s = await g.see()
    if (s.phase !== 'live') throw Error(s.phase)
    await sleep(1300)
    await capture(g)
  })
  await r.step('losing focus while running and firing releases everything', async () => {
    await g.key('w', true)
    await g.page.mouse.down()
    await sleep(250)
    await g.page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await sleep(500)
    const a = await g.see()
    await sleep(400)
    const b = await g.see()
    await g.page.mouse.up()
    await g.key('w', false)
    if (a.fired !== b.fired || Math.hypot(b.me.vx, b.me.vz) > 0.05) throw Error(`fired ${a.fired}->${b.fired}, speed ${b.me.vx},${b.me.vz}`)
  })
  let before = await h.see()
  for (let n = before.score[0] + 1; n <= 5; n++) {
    await r.step(`round ${n}: host kills`, async () => {
      await h.live()
      before = await h.see()
      const taps = await kill(h)
      if (n === 1) {
        await until('guest dead', async () => (await g.see()).dead, 2000)
        await sleep(350)
        await Promise.all([h.snap('rival-dead'), g.snap('death-view')])
      }
      await until('score', async () => (await h.see()).score[0] === n, 3000)
      await agree(h, g, 'score')
      if (n < 5) {
        await h.phase('countdown', 4000)
        const s = await h.see()
        if (Math.sign(s.me.x - 1.43) === Math.sign(before.me.x - 1.43)) throw Error('sides did not swap')
        if (s.ammo !== 24 || s.hp.some((x) => x !== 100)) throw Error('not reset')
      }
      return `${taps} tap(s)`
    })
  }
  await r.step('first to five ends the match on both', async () => {
    await Promise.all([h.phase('over', 4000), g.phase('over', 4000)])
    await sleep(500)
    await Promise.all([h.snap('result-win'), g.snap('result-lose')])
    return !(await h.see()).locked
  })
  await r.step('rematch needs both, then resets', async () => {
    await ready(g)
    await sleep(700)
    if ((await h.see()).phase !== 'over') throw Error('started with one vote')
    await h.snap('rematch-wanted')
    await ready(h)
    await Promise.all([h.live(), g.live()])
    const s = await g.see()
    return s.score.join() === '0,0' && s.hp.join() === '100,100'
  })
  await r.step('second match: guest wins five straight', async () => {
    await capture(g)
    for (let n = 1; n <= 5; n++) {
      await kill(g)
      await until('guest score ' + n, async () => (await h.see()).score[1] === n, 3000)
    }
    await Promise.all([h.phase('over', 4000), g.phase('over', 4000)])
    return (await g.see()).score.join() === '0,5' && (await h.see()).score.join() === '0,5'
  })
}

async function combat() {
  const { h, g } = await pair('?delay=35&jitter=10&loss=2')
  await ready(h, g)
  await Promise.all([h.live(), g.live()])
  await Promise.all([capture(h), capture(g)])
  await r.step('spawn: pillar blocks sight and bullets', async () => {
    const s = await g.see()
    if (clear(s.me, s.rival)) throw Error('spawns can see each other')
    await g.settle('head')
    await g.tap()
    await sleep(500)
    await g.snap('duel-spawn')
    const a = await h.see()
    return a.hp.join() === '100,100' && (await g.see()).tally.predicted === 0
  })
  await r.step('automatic fire: held trigger, ammunition agrees', async () => {
    await g.turn(600, -60)
    const { ammo } = await g.see()
    await g.page.mouse.down()
    await sleep(700)
    await g.snap('first-person-burst')
    await h.settle('body')
    await h.snap('rival-firing-far')
    await sleep(300)
    await g.page.mouse.up()
    await sleep(500)
    const mine = await g.see()
    const truth = await h.page.evaluate(() => qa.session.snap.players[1].gun.ammo)
    const shots = ammo - mine.ammo
    if (truth !== mine.ammo || shots < 7) throw Error(`guest ${mine.ammo}, host ${truth}`)
    return `${shots} rounds, both say ${truth}`
  })
  await r.step('reload is seen, locks fire and refills on both ends', async () => {
    await g.page.keyboard.press('r')
    await until('host sees reload', async () => (await h.see()).rival.reload > 0.1, 2000)
    await g.page.mouse.down()
    await sleep(500)
    await g.page.mouse.up()
    await until('full', async () => (await g.see()).ammo === 24, 3500)
    await sleep(1200)
    const truth = await h.page.evaluate(() => qa.session.snap.players[1].gun.ammo)
    return truth === 24 && (await g.see()).reload < 0
  })
  await r.step('body hits: 27 each, both ends agree', async () => {
    await peek(g)
    const seen = []
    for (let i = 0; i < 2; i++) {
      await g.settle('body')
      await g.tap()
      if (!i) {
        await sleep(20)
        await g.snap('hit-marker')
        await until('host hurt', async () => (await h.see()).hp[0] < 100, 1500)
        await h.snap('hurt')
      }
      await sleep(600)
      const [a, b] = await Promise.all([g.see(), h.see()])
      if (a.hp.join() !== b.hp.join()) throw Error(`${a.hp} vs ${b.hp}`)
      seen.push(a.hp[0])
    }
    if (seen.join() !== '73,46') throw Error('health ' + seen)
    return seen.join(' ')
  })
  await r.step('host shoots back, guest sees it', async () => {
    await h.settle('body')
    await h.page.mouse.down()
    await sleep(70)
    await until('guest hears', async () => (await g.see()).rival?.shotAge < 0.05, 1500)
    await g.settle('body')
    await g.snap('rival-firing')
    await h.page.mouse.up()
    await sleep(500)
    const [a, b] = await Promise.all([g.see(), h.see()])
    return a.hp.join() === b.hp.join() || (a.score.join() === b.score.join())
  })
  await r.step('headshot kills at once from full health', async () => {
    await g.phase('countdown', 1500).catch(() => {})
    if ((await g.see()).live === 'live') await kill(g, 'body')
    await until('new round', async () => (await g.see()).hp.join() === '100,100' && (await g.see()).live === 'live', 9000)
    const { score } = await g.see()
    await peek(g)
    await g.settle('head')
    await g.tap()
    await until('dead', async () => (await h.see()).dead, 1500)
    await sleep(500)
    return (await h.see()).score[1] === score[1] + 1
  })
  await r.step('trade: neither side scores twice, both agree', async () => {
    await Promise.all([h.live(), g.live()])
    await peek(g)
    await Promise.all([g.settle('head'), h.settle('head')])
    const { score } = await h.see()
    await Promise.all([g.page.mouse.down(), h.page.mouse.down()])
    await sleep(60)
    await Promise.all([g.page.mouse.up(), h.page.mouse.up()])
    await sleep(1300)
    const [a, b] = await Promise.all([g.see(), h.see()])
    const gained = b.score[0] + b.score[1] - score[0] - score[1]
    if (a.score.join() !== b.score.join() || gained > 1) throw Error(`${a.score} vs ${b.score}`)
    return gained ? `won by ${b.score[0] > score[0] ? 'host' : 'guest'}` : 'draw'
  })
  await r.step('resizing mid-match keeps the picture whole', async () => {
    for (const [width, height] of [
      [1920, 1080],
      [2560, 1080],
      [800, 600],
    ]) {
      await g.page.setViewportSize({ width, height })
      await sleep(250)
      await g.snap(`duel-${width}x${height}`)
      const size = await g.page.evaluate(() => [innerWidth / innerHeight, document.querySelector('#view').width / document.querySelector('#view').height])
      if (Math.abs(size[0] - size[1]) > 0.01) throw Error(size.join())
    }
  })
  const t = (await g.see()).tally
  r.ok('every predicted hit was confirmed', t.predicted === t.agreed && !t.late, JSON.stringify(t))
}

async function seats() {
  const { h, g, code } = await pair('?delay=30&jitter=5')
  await ready(h, g)
  await Promise.all([h.live(), g.live()])
  await r.step('third tab is turned away', async () => {
    const third = await rig.tab('third', '?delay=30&jitter=5')
    await until('listed as full', async () => (await third.page.locator('#yards').innerText()).includes('FULL'))
    await joinCode(third, code)
    await until('refused', async () => (await third.see()).link === 'closed', 6000)
    const { message } = await third.see()
    await third.snap('yard-full')
    if ((await g.see()).phase !== 'live') throw Error('match disturbed')
    await third.page.locator('#leave').click()
    await r.step('unknown code says so', async () => {
      await joinCode(third, code === '111111' ? '222222' : '111111')
      await until('refused', async () => (await third.see()).link === 'closed', 9000)
      return (await third.see()).message
    })
    await third.page.locator('#leave').click()
    await r.step('typing a code never moves the player', async () => {
      const a = (await third.see()).me
      await third.page.locator('#room').click()
      await third.page.keyboard.type('w12d a3 ')
      await sleep(400)
      const s = await third.see()
      const box = await third.page.locator('#room').inputValue()
      if (box !== '123' || s.me.x !== a.x || s.me.z !== a.z) throw Error(`box ${box}`)
    })
    await third.page.close()
    return message
  })
  await r.step('hidden rival pauses, returning resumes with the score', async () => {
    await capture(h)
    await kill(h)
    await until('scored', async () => (await g.see()).score[0] === 1, 3000)
    await Promise.all([h.live(), g.live()])
    const hide = (on) =>
      g.page.evaluate((on) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => on })
        document.dispatchEvent(new Event('visibilitychange'))
      }, on)
    await hide(true)
    await h.phase('paused', 3000)
    await sleep(200)
    await h.snap('paused')
    await hide(false)
    await Promise.all([h.live(), g.live()])
    return (await h.see()).score.join() === '1,0'
  })
  await r.step('guest reload reclaims the seat and score', async () => {
    await g.page.reload()
    await until('seated', async () => (await g.see()).link === 'up')
    await g.live()
    return (await g.see()).score.join() === '1,0'
  })
  await r.step('duplicated tab takes over, the old one is told', async () => {
    const copy = await rig.tab('copy', '?delay=30&jitter=5')
    const seat = await g.page.evaluate(() => sessionStorage.getItem('float-yard-seat'))
    await copy.page.evaluate((s) => sessionStorage.setItem('float-yard-seat', s), seat)
    await joinCode(copy, code)
    await until('old closed', async () => (await g.see()).link === 'closed', 6000)
    const { message } = await g.see()
    await until('copy live', async () => (await copy.see()).live === 'live')
    await copy.page.close()
    return message
  })
  await r.step('guest who closes the tab: host is told, then can rejoin', async () => {
    await until('host notices', async () => (await h.see()).message, 6000)
    const { message } = await h.see()
    await g.page.locator('#leave').click()
    await joinCode(g, code)
    await until('back', async () => (await g.see()).link === 'up', 6000)
    return message
  })
  await r.step('guest leaves on purpose: seat reopens, new match starts clean', async () => {
    await until('leave button', () => g.page.locator('#leave').isVisible())
    await g.page.locator('#leave').click()
    await until('open again', async () => (await h.see()).link === 'waiting', 4000)
    if ((await h.see()).locked) await h.snap('host-stuck-captured')
    const row = g.page.locator('#yards button:not([disabled])')
    await row.waitFor()
    await row.click()
    await until('up', async () => (await g.see()).link === 'up' && (await h.see()).link === 'up')
    if ((await h.see()).locked) throw Error('host mouse still captured with the lobby hidden')
    return (await h.see()).score.join() === '0,0'
  })
  await h.page.evaluate(() => document.exitPointerLock())
  await r.step('host leaves: guest gets a clear message', async () => {
    await until('leave button', () => h.page.locator('#leave').isVisible())
    await h.page.locator('#leave').click()
    await until('closed', async () => (await g.see()).link === 'closed', 5000)
    await g.snap('host-left')
    return (await g.see()).message
  })
  await r.step('practice range works after a duel', async () => {
    await g.page.locator('#leave').click()
    await capture(g)
    await sleep(100)
    const a = await g.see()
    // The opening tap from the range test: the pillar target's head.
    await g.turn(37, -96)
    await g.page.mouse.down()
    await g.page.mouse.up()
    await sleep(150)
    await g.snap('practice-after')
    const s = await g.page.evaluate(() => ({ kills: qa.stats.kills, hits: qa.stats.hits }))
    await g.key('w', true)
    await sleep(400)
    await g.key('w', false)
    const b = await g.see()
    if (a.phase !== 'range' || Math.hypot(a.me.x - b.me.x, a.me.z - b.me.z) < 0.5) throw Error('did not move')
    if (!s.hits) throw Error('no target hit')
    return JSON.stringify(s)
  })
}

// Moving fights over ordinary links, then worse ones and two outages.
async function links() {
  await fights([
    ['30 ms, 2%', '?delay=30&jitter=8&loss=2'],
    ['75 ms, 2%', '?delay=75&jitter=15&loss=2'],
    ['150 ms, 5%', '?delay=150&jitter=30&loss=5'],
  ])
}
async function rough() {
  await fights([
    ['250 ms, 5%', '?delay=250&jitter=40&loss=5'],
    ['60 ms, irregular 9/s', '?delay=60&jitter=45&loss=3&rate=9'],
  ])
  await outages()
}
async function fights(conditions) {
  for (const [name, query] of conditions) {
    await r.step(name, async () => {
      const { h, g } = await pair(query)
      await ready(h, g)
      await Promise.all([h.live(), g.live()])
      await Promise.all([capture(h), capture(g)])
      for (const p of [h, g]) await p.page.evaluate(() => ((frames.length = 0), (leaps.length = 0), (hitLog.length = 0)))
      const end = Date.now() + 6500
      // Both strafe out and back while tracking and tapping at chests.
      const fight = async (p, offset) => {
        for (let i = offset; Date.now() < end; i++) {
          const s = await p.see()
          if (s.live !== 'live') {
            await p.release()
            await sleep(60)
            continue
          }
          const k = Math.floor(i / 5) % 2 ? 'a' : 'd'
          await p.key('a', k === 'a')
          await p.key('d', k === 'd')
          if (s.rival && !s.rival.dead && clear(s.me, s.rival, 0.7)) {
            await p.aim('body')
            await p.page.mouse.down()
            await p.page.mouse.up()
          }
          await sleep(90)
        }
        await p.release()
      }
      await Promise.all([fight(h, 0), fight(g, 2)])
      await sleep(1700)
      const [a, b] = await Promise.all([h.see(), g.see()])
      const measure = (p) =>
        p.page.evaluate(() => ({ frames: [...frames], leaps: leaps.filter(([d, dt]) => d > 7.5 * dt * 1.6 + 0.05).length, seen: leaps.length, big: leaps.filter(([d, dt]) => d > 7.5 * dt * 1.6 + 0.05).map((l) => l.map((x) => +x.toFixed(2)).join('/')), log: hitLog, worst: Math.max(0, ...leaps.map((l) => l[0])) }))
      const [m, n] = await Promise.all([measure(h), measure(g)])
      if (a.live === b.live && a.score.join() !== b.score.join()) throw Error(`scores ${a.score} vs ${b.score}`)
      await Promise.all([h.page.close(), g.page.close()])
      const ms = (x) => x.toFixed(1)
      return [
        `ping ${a.ping}/${b.ping}`,
        `updates ${a.rate}/${b.rate} per s`,
        `frames p50 ${ms(quantile(n.frames, 0.5))} p95 ${ms(quantile(n.frames, 0.95))} ms`,
        `rival jumps host ${m.leaps}/${m.seen} guest ${n.leaps}/${n.seen}, largest ${m.worst.toFixed(2)}/${n.worst.toFixed(2)} m`,
        `hits host ${JSON.stringify(a.tally)} guest ${JSON.stringify(b.tally)}`,
        `leaps ${JSON.stringify([m.big, n.big])}`,
        `guest hit log ${n.log.join(' ')}`,
        `host hit log ${m.log.join(' ')}`,
        `repairs ${b.stats.repairs} snaps ${b.stats.snaps}`,
        `score ${a.score.join(':')}`,
      ].join('; ')
    })
    for (const p of rig.context.pages()) await p.close()
  }
}
async function outages() {
  await r.step('outages of 1 s and 5 s', async () => {
    const { h, g } = await pair('?delay=40&jitter=10&loss=1')
    await ready(h, g)
    await Promise.all([h.live(), g.live()])
    const { epoch } = await g.see()
    await g.key('w', true)
    await g.page.evaluate(() => (window.cut = true))
    await sleep(1000)
    await g.page.evaluate(() => (window.cut = false))
    await g.key('w', false)
    await sleep(900)
    const [x, y] = [await h.see(), await g.see()]
    const gap = Math.hypot(x.rival.x - y.me.x, x.rival.z - y.me.z)
    if (y.epoch !== epoch || y.phase !== 'live' || gap > 0.05) throw Error(`1 s cut: ${y.phase}, gap ${gap}`)
    await g.page.evaluate(() => (window.cut = true))
    await until('host pauses', async () => (await h.see()).phase === 'paused', 3000)
    await sleep(3200)
    await g.snap('cut-guest')
    await g.page.evaluate(() => (window.cut = false))
    await Promise.all([h.live(), g.live()])
    return `1 s: play continued, gap ${(gap * 1000).toFixed(0)} mm. 5 s: paused, then replayed the point`
  })
}
