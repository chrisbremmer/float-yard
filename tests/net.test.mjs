import test from 'node:test'
import assert from 'node:assert/strict'
import { hostDuel, joinDuel, openYards } from '../src/session.ts'
import { Playback } from '../src/playback.ts'
import { cast } from '../src/ballistics.ts'
import { spawn } from '../src/move.ts'
import { Rifle } from '../src/rifle.ts'
import { packHost, packInputs, readGuest, readHost, settle, unpackInputs, version } from '../src/wire.ts'
import { liveLink, Page, SimNet, run, seeded } from './helpers/sim-room.mjs'

const verbose = !!process.env.NET_REPORT
const options = (net, token, extra = {}) => ({
  token,
  now: () => net.now,
  random: net.random,
  later: (fn, ms) => net.at(net.now + ms, fn),
  ...extra,
})
const host = (net, peer = 'aa', extra = {}) =>
  new Page(net, hostDuel(net.open(peer), options(net, 'host-token', { gravity: 400, code: '123456', ...extra })))
const guest = (net, peer = 'bb', token = 'guest-token', extra = {}) =>
  new Page(net, joinDuel(net.open(peer), options(net, token, { code: '123456', ...extra })), { phase: 7 })
async function seated(conditions) {
  const net = new SimNet(conditions)
  const a = host(net)
  await run(net, [a], 1300)
  const b = guest(net)
  assert.ok(await run(net, [a, b], 6000, () => b.session.link === 'up'), 'guest seated')
  return { net, a, b, pages: [a, b] }
}
async function live(conditions) {
  const game = await seated(conditions)
  const { net, a, b, pages } = game
  a.session.setReady()
  b.session.setReady()
  assert.ok(await run(net, pages, 8000, () => pages.every((p) => p.session.phase === 'live')), 'live')
  return game
}
// Leave one page behind without a goodbye.
function crash(net, page, peer) {
  page.asleep = true
  for (const members of net.members.values()) members.get(peer)?.vanish()
}
const set = (...keys) => new Set(keys)
const wander = (seed, tilt = 1.2) => {
  const random = seeded(seed)
  let until = 0,
    keys = set(),
    rate = 0,
    trigger = false
  return (s, now) => {
    if (now > until) {
      until = now + 80 + random() * 420
      keys = set(...['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyC'].filter(() => random() < 0.38))
      rate = (random() - 0.5) * 0.09
      trigger = random() < 0.4
    }
    s.player.yaw += rate
    s.player.pitch = tilt
    return { keys, trigger, reload: s.gun.ammo === 0 }
  }
}
// Strafe, jump and fire at the figure drawn on this player's own screen.
const hunt = (seed, skill = 0.03) => {
  const random = seeded(seed)
  let side = 'KeyA',
    until = 0
  return (s, now) => {
    const r = s.rival()
    if (!r || r.dead) return {}
    if (now > until) {
      until = now + 200 + random() * 500
      side = ['KeyA', 'KeyD', 'KeyA', 'KeyD', 'KeyW', random() < 0.5 ? 'KeyW' : 'KeyS'][Math.floor(random() * 6)]
      if (Math.hypot(r.x - s.player.x, r.z - s.player.z) > 12) side = random() < 0.6 ? 'KeyW' : side
    }
    const p = s.player
    const dx = r.x - p.x,
      dy = r.y + r.eye * 0.7 - p.y - p.eye,
      dz = r.z - p.z
    p.yaw = Math.atan2(-dx, -dz) - s.gun.yaw + (random() - 0.5) * skill
    p.pitch = Math.max(-1.5, Math.min(1.5, Math.atan2(dy, Math.hypot(dx, dz)) - s.gun.pitch))
    return { keys: set(side, ...(random() < 0.02 ? ['Space'] : [])), trigger: Math.sin(now / 130 + seed) > 0, reload: !s.gun.ammo }
  }
}
function watch(page) {
  const m = { frames: 0, jumps: 0, worst: 0, held: 0, delay: 0, repair: 0 }
  let last, epoch
  page.onFrame = () => {
    const s = page.session
    const r = s.rival()
    const c = s.correction
    m.repair = Math.max(m.repair, Math.hypot(c.x, c.y, c.z))
    if (!r || s.phase !== 'live') return void (last = null)
    if (last && epoch === s.epoch) {
      const moved = Math.hypot(r.x - last.x, r.z - last.z)
      m.frames++
      m.delay += s.delay
      m.worst = Math.max(m.worst, moved)
      // 7.5 m/s is the horizontal limit, plus 12% playback nudge and rounding.
      if (moved > (7.5 * 1.13 * page.period) / 1000 + 0.02) m.jumps++
      if (moved < 1e-6 && Math.hypot(r.vx, r.vz) > 1) m.held++
    }
    last = r
    epoch = s.epoch
  }
  return m
}

test('commands survive packing exactly and a full window stays small', () => {
  const random = seeded(4)
  const inputs = Array.from({ length: 120 }, (_, i) =>
    settle({
      n: i + 500,
      keys: Math.floor(random() * 128),
      yaw: (random() - 0.5) * 900,
      pitch: (random() - 0.5) * 3.06,
      trigger: random() < 0.5,
      press: random() < 0.5,
      reload: random() < 0.1,
      view: 90000 + i + random(),
      at: 90031 + i,
    }),
  )
  const packed = packInputs(inputs)
  assert.deepEqual(unpackInputs(JSON.parse(JSON.stringify(packed))), inputs)
  assert.ok(JSON.stringify(packed).length < 1900)
  assert.deepEqual(unpackInputs(0), [])
  for (const bad of [null, {}, [1, 2, 3], [1, 0, 0, '!!'], [1, 0, 0, 'AAAA'], [0, 0, 0, packed[3]], [1, 0, 0, 'A'.repeat(5000)], [1, NaN, 0, packed[3]]])
    assert.equal(unpackInputs(bad), null)
})

test('hostile packets are refused without throwing', async () => {
  const random = seeded(8)
  const junk = () => [null, NaN, -1, 1e300, '', 'x', [], {}, [[]], true, 5, undefined][Math.floor(random() * 12)]
  const { net, a, b, pages } = await live()
  const good = { h: a.session.packet(), g: b.session.packet() }
  for (const [kind, read] of [['h', readHost], ['g', readGuest]]) {
    assert.ok(read(JSON.parse(JSON.stringify(good[kind]))))
    assert.equal(read(junk()), null)
    for (let i = 0; i < 1500; i++) {
      const copy = JSON.parse(JSON.stringify(good[kind]))
      let at = copy
      for (;;) {
        const keys = Object.keys(at)
        const key = keys[Math.floor(random() * keys.length)]
        if (at[key] && typeof at[key] === 'object' && random() < 0.7 && Object.keys(at[key]).length) at = at[key]
        else {
          at[key] = junk()
          break
        }
      }
      const state = read(copy)?.state
      if (state) assert.ok(state.players.every((f) => [f.p.x, f.p.y, f.p.z, f.p.yaw, f.p.pitch, f.hp, f.gun.ammo].every(Number.isFinite)))
    }
  }
  const troll = await net.open('zz').join('yard-123456')
  for (const d of [junk(), { k: 'g', v: version }, { k: 'h', v: version, st: 4 }, { k: 'g', v: 99 }]) {
    await troll.presence({ d: d ?? 0 })
    await run(net, pages, 100)
  }
  assert.ok(pages.every((p) => p.session.link === 'up' && p.session.phase === 'live'))
})

test('the worst host packet fits and keeps kills and points', () => {
  const p = Object.assign(spawn(), { x: -19.123456, y: 12.345678, z: -40.987654, vx: -7.1234567, vy: -11.7654321, yaw: 6.1234567 })
  const pose = (t) => ({ ...p, t, reload: 0.123456 })
  const fighter = { p, gun: new Rifle(), hp: 100, ack: 99999, dead: false }
  const types = ['step', 'shot', 'hit', 'land', 'jump', 'kill']
  const events = Array.from({ length: 90 }, (_, i) => ({ id: 9000 + i, type: types[i % 6], seat: 0, t: 99999, damage: 27, x: -19.12, y: 12.34, z: -40.12 }))
  events.push({ id: 9999, type: 'point', seat: 1, t: 99999 })
  const packet = packHost({
    v: version, s: 'abcdefghijklmnop', u: 'abcdefghijklmn', r: 1e6, q: 1e8, e: [1e8, 200], h: 0, b: 0, k: 'h', c: 0,
    g: { s: 'abcdefghijklmnop', u: 'abcdefghijklmn' }, m: 3,
    state: { tick: 99999, epoch: 30, phase: 'live', until: 99999, gravity: 400, score: [4, 4], ready: [false, false], players: [fighter, fighter] },
    poses: Array.from({ length: 15 }, (_, i) => pose(99957 + i * 3)),
    events,
  })
  assert.ok(JSON.stringify({ d: packet }).length < 3600)
  const read = readHost(JSON.parse(JSON.stringify(packet)))
  assert.equal(read.events.filter((e) => e.type === 'kill').length, 15)
  assert.equal(read.events.at(-1).type, 'point')
  assert.equal(read.poses.length, 15)
})

test('interpolates through the shortest yaw arc and reports exactly what it drew', () => {
  const playback = new Playback()
  const pose = (t, x, yaw) => ({ ...spawn(), t, x, yaw, reload: -1 })
  playback.push([pose(0, 0, Math.PI - 0.1)], 900)
  playback.push([pose(12, 1, -Math.PI + 0.1)], 1000)
  playback.advance(1000)
  playback.advance(1050)
  const drawn = playback.sample()
  assert.equal(drawn.t, playback.view)
  assert.ok(drawn.x > 0.3 && drawn.x < 0.7)
  assert.ok(Math.abs(drawn.x - drawn.t / 12) < 1e-9)
  assert.ok(Math.abs(Math.abs(Math.atan2(Math.sin(drawn.yaw), Math.cos(drawn.yaw))) - Math.PI) < 0.06)
  // Silence: stop on the newest pose. Never run on through a wall.
  for (let t = 1060; t < 2000; t += 16) playback.advance(t)
  assert.equal(playback.sample().x, 1)
})

test('after a half-second hitch the rival hurries back instead of teleporting', () => {
  const playback = new Playback()
  const pose = (t) => ({ ...spawn(), t, x: t, reload: -1 })
  const send = (now) => playback.push(Array.from({ length: 60 }, (_, i) => pose(Math.round(now * 0.12) - 59 + i)), now)
  let last = 0,
    worst = 0
  for (let now = 1000; now < 6000; now += 10) {
    if (now % 40 === 0 && (now < 3000 || now > 3480)) send(now)
    playback.advance(now)
    const { x } = playback.sample()
    if (now > 1500) worst = Math.max(worst, x - last)
    last = x
  }
  assert.ok(worst < 1.2 * 2, `moved ${worst} ticks in a 1.2 tick frame`)
  assert.ok(Math.abs(6000 * 0.12 - last - playback.delay * 0.12) < 4, 'and is current again')
})

test('an advertised yard is found, seats a friend and closes behind them', async () => {
  const net = new SimNet({ delay: 30 })
  const a = host(net)
  const visitor = net.open('cc')
  assert.equal(a.session.link, 'joining')
  await run(net, [a], 1600)
  assert.equal(a.session.link, 'waiting')
  assert.deepEqual(openYards(visitor), [{ code: '123456', gravity: 400, players: 1, mine: false }])
  await visitor.presence({ yard: { v: version, code: '<b>', gravity: 400, open: 1 } })
  const b = guest(net)
  assert.ok(await run(net, [a, b], 3000, () => b.session.link === 'up' && a.session.link === 'up'))
  await run(net, [a, b], 300)
  assert.equal(openYards(visitor)[0].players, 2)
  const c = guest(net, 'dd', 'someone-else')
  await run(net, [a, b, c], 1500)
  assert.equal(c.session.link, 'closed')
  assert.equal(c.session.message, 'Yard is full.')
  assert.equal(b.session.link, 'up')
  a.session.leave()
  await run(net, [a, b], 800)
  assert.equal(b.session.link, 'closed')
  assert.equal(b.session.message, 'The host closed the yard.')
  assert.deepEqual(openYards(visitor), [])
})

test('an unknown code, a bad code and another version each say why', async () => {
  const net = new SimNet()
  const lost = guest(net)
  await run(net, [lost], 5000)
  assert.equal(lost.session.link, 'joining')
  await run(net, [lost], 1500)
  assert.equal(lost.session.message, 'No yard with that code.')
  assert.equal(joinDuel(net.open('x1'), options(net, 't', { code: '12' })).link, 'closed')
  const old = await net.open('old').join('yard-123456')
  await old.presence({ d: { k: 'h', v: version + 1, r: 1 } })
  const b = guest(net, 'b2')
  await run(net, [b], 500)
  assert.match(b.session.message, /different version.*share the latest version, then both refresh/)
})

test('two hosts never share a code, even when they open together', async () => {
  const net = new SimNet({ delay: 40 })
  const first = host(net, 'aa')
  await run(net, [first], 1500)
  const second = host(net, 'cc', { token: 'other' })
  await run(net, [first, second], 3000)
  assert.equal(first.session.code, '123456')
  assert.notEqual(second.session.code, '123456')
  assert.equal(second.session.link, 'waiting')
  const pair = [host(net, 'e1', { code: '777777', token: 'one' }), host(net, 'e2', { code: '777777', token: 'two' })]
  await run(net, pair, 3500)
  assert.equal(pair.filter((p) => p.session.code === '777777').length, 1)
  assert.ok(pair.every((p) => p.session.link === 'waiting'))
})

test('ready pressed before the welcome waits for it, and both must agree', async () => {
  const net = new SimNet({ delay: 60 })
  const a = host(net)
  await run(net, [a], 1300)
  const b = guest(net)
  b.session.setReady()
  await run(net, [a, b], 1500)
  assert.deepEqual([...a.session.ready], [false, true])
  assert.equal(a.session.phase, 'waiting')
  a.session.setReady()
  assert.equal(a.session.phase, 'countdown')
  await run(net, [a, b], 400)
  assert.equal(b.session.phase, 'countdown')
  assert.ok(b.session.remaining > 1.5 && b.session.remaining < 3)
  let liveA, liveB
  await run(net, [a, b], 4000, () => {
    if (a.session.phase === 'live') liveA ??= net.now
    if (b.session.phase === 'live') liveB ??= net.now
    return liveA && liveB
  })
  assert.ok(Math.abs(liveA - liveB) < 60, `starts differ by ${liveA - liveB} ms`)
})

test('agreement keeps the camera untouched; disagreement replays only unacknowledged input', async () => {
  const { net, a, b, pages } = await live({ delay: 50 })
  const s = b.session
  b.play = () => ({ keys: set('KeyW', 'KeyD') })
  await run(net, pages, 700)
  assert.equal(s.stats.repairs, 0)
  // Shove the authoritative player, as if another browser rounded differently.
  a.session.duel.players[1].p.x += 0.2
  s.player.yaw = 40.5
  b.play = () => ({ keys: set('KeyW') })
  await run(net, pages, 600)
  assert.ok(s.stats.repairs >= 1 && s.stats.repairs < 12)
  assert.equal(s.stats.snaps, 0)
  assert.ok(s.stats.maxRepair > 0.1)
  assert.equal(s.player.yaw, 40.5)
  b.play = () => ({})
  await run(net, pages, 900)
  const truth = a.session.duel.players[1].p
  assert.ok(Math.hypot(truth.x - s.player.x, truth.z - s.player.z) < 0.002)
  assert.ok(Math.hypot(s.correction.x, s.correction.z) < 0.001)
})

test('a new life resets sequence, rifle and view', async () => {
  const { net, a, b, pages } = await live({ delay: 40 })
  b.play = () => ({ keys: set('KeyW'), trigger: true })
  await run(net, pages, 500)
  assert.ok(b.session.gun.fired > 0 && b.session.sequence > 30)
  const epoch = b.session.epoch
  a.session.duel.pause(true)
  a.session.duel.pause(false)
  assert.ok(await run(net, pages, 1000, () => b.session.epoch > epoch))
  assert.equal(b.session.gun.fired, 0)
  assert.equal(b.session.sequence, 0)
  assert.equal(b.session.tick(set('KeyW'), true, true, false), undefined)
  assert.equal(b.session.sequence, 0)
})

test('a reload keeps the seat and score, a duplicated tab takes over, a stranger does not', async () => {
  const { net, a, b, pages } = await live({ delay: 40 })
  a.session.duel.score = [2, 1]
  crash(net, b, 'bb')
  const again = guest(net, 'b2')
  assert.ok(await run(net, [a, again], 6000, () => again.session.phase === 'live'), 'resumed without readying again')
  assert.deepEqual([...again.session.score], [2, 1])
  assert.ok(!JSON.stringify(again.session.packet()).includes('guest-token'))
  const twin = guest(net, 'b3')
  await run(net, [a, again, twin], 1500)
  assert.equal(again.session.message, 'Opened in another tab.')
  assert.equal(twin.session.link, 'up')
  assert.deepEqual([...twin.session.score], [2, 1])
  const stranger = guest(net, 'b4', 'not-them')
  await run(net, [a, twin, stranger], 1500)
  assert.equal(stranger.session.message, 'Yard is full.')
  assert.equal(twin.session.link, 'up')
  assert.equal(pages.length, 2)
})

test('a guest who leaves opens the seat at once; one who vanishes is held for 20 s', async () => {
  const { net, a, b, pages } = await live()
  a.session.duel.score = [3, 0]
  b.session.leave()
  await run(net, pages, 400)
  assert.equal(a.session.link, 'waiting')
  assert.deepEqual([...a.session.score], [0, 0])
  const c = guest(net, 'c1', 'third')
  await run(net, [a, c], 1000)
  assert.equal(c.session.link, 'up')
  crash(net, c, 'c1')
  await run(net, [a], 3000)
  assert.equal(a.session.link, 'stalled')
  assert.match(a.session.message, /Holding the seat/)
  await run(net, [a], 18000)
  assert.equal(a.session.link, 'waiting')
})

test('a reloaded host brings the match back; a missing one ends it', async () => {
  const { net, a, b } = await live({ delay: 40 })
  crash(net, a, 'aa')
  await run(net, [b], 2500)
  assert.equal(b.session.link, 'stalled')
  assert.match(b.session.message, /Waiting for them/)
  const back = host(net, 'a2', { score: [1, 3] })
  await run(net, [back, b], 3000)
  assert.equal(back.session.code, '123456')
  assert.equal(b.session.link, 'up')
  assert.deepEqual([...b.session.score], [1, 3])
  back.session.setReady()
  b.session.setReady()
  assert.ok(await run(net, [back, b], 5000, () => b.session.phase === 'live'))
  crash(net, back, 'a2')
  await run(net, [b], 21000)
  assert.equal(b.session.link, 'joining')
  assert.equal(b.session.message, 'Waiting for the host to come back…')
  await run(net, [b], 15 * 60000)
  assert.equal(b.session.link, 'closed')
  assert.equal(b.session.message, 'The host left.')
})

test('a hidden page pauses both, for as long as it likes, and returns to a countdown', async () => {
  for (const seat of [0, 1]) {
    const { net, pages } = await live({ delay: 40 })
    const [hidden, other] = seat ? [pages[1], pages[0]] : pages
    hidden.session.setAway(true)
    hidden.asleep = true
    await run(net, [other], 30000)
    assert.equal(other.session.phase, 'paused')
    assert.ok(other.session.rivalAway)
    assert.equal(other.session.link, 'up')
    hidden.asleep = false
    hidden.next = net.now
    hidden.session.setAway(false)
    assert.ok(await run(net, pages, 6000, () => pages.every((p) => p.session.phase === 'live')), `seat ${seat}: ${pages.map((p) => [p.session.phase, p.session.link, p.session.message])}`)
    assert.ok(!other.session.rivalAway)
  }
})

test('interruptions: one second plays on, five seconds pauses and replays the point', async () => {
  for (const [ms, replay] of [[1000, false], [5000, true]]) {
    const { net, a, b, pages } = await live({ delay: 40 })
    a.play = wander(3)
    b.play = wander(4)
    await run(net, pages, 1500)
    const epoch = a.session.epoch
    net.cut.add('bb')
    await run(net, pages, ms)
    net.cut.delete('bb')
    await run(net, pages, 1200)
    assert.equal(a.session.epoch > epoch, replay, `${ms} ms`)
    assert.ok(await run(net, pages, 5000, () => pages.every((p) => p.session.phase === 'live' && p.session.link === 'up')))
    a.play = b.play = () => ({})
    await run(net, pages, 1500)
    const truth = a.session.duel.players[1].p,
      mine = b.session.player
    assert.ok(Math.hypot(truth.x - mine.x, truth.y - mine.y, truth.z - mine.z) < 0.003)
    assert.ok(b.session.unacknowledged < 60)
  }
})

test('packets that overtake each other never move anything backwards', async () => {
  const { net, a, b, pages } = await live({ delay: 90, jitter: 85, reorder: true, seed: 5 })
  a.play = wander(1)
  b.play = wander(2)
  let last = -1,
    epoch = -1
  b.onFrame = () => {
    const s = b.session
    if (s.epoch !== epoch) last = -1
    epoch = s.epoch
    const r = s.rival()
    if (r) assert.ok(r.t >= last)
    if (r) last = r.t
  }
  await run(net, pages, 6000)
  assert.ok(a.session.stats.stale + b.session.stats.stale > 0, 'the test did reorder')
  assert.equal(b.session.stats.repairs, 0)
})

const conditions = [
  { delay: 30, loss: 2, jitter: 8 },
  { delay: 75, loss: 2, jitter: 15 },
  { delay: 75, loss: 5, jitter: 25 },
  { delay: 150, loss: 5, jitter: 30 },
  { delay: 250, loss: 5, jitter: 40 },
  { delay: 60, loss: 3, jitter: 45, irregular: 0.8 },
  { delay: 40, loss: 2, jitter: 10, rate: 9 },
  { ...liveLink, loss: 0 },
]
const label = (c) => c.hold ? 'the live link' : `${c.delay} ms ±${c.jitter}, ${c.loss}% loss, ${c.rate ?? 14.5}/s${c.irregular ? ' irregular' : ''}`

for (const [i, c] of conditions.entries())
  test(`every command counts once: ${label(c)}`, async () => {
    const { net, a, b, pages } = await live({ ...c, seed: 20 + i })
    const seen = pages.map(watch)
    a.play = wander(50 + i)
    b.play = wander(90 + i)
    const bytes = [[], []]
    await run(net, pages, 12000, () => {
      pages.forEach((p, k) => bytes[k].push(p.session.stats.bytes))
      return false
    })
    a.play = b.play = () => ({})
    await run(net, pages, 2500)
    const shots = (page, seat) => page.events.filter((e) => e.type === 'shot' && e.seat === seat)
    assert.equal(a.session.epoch, 1)
    assert.equal(shots(a, 1).length, b.shots)
    assert.equal(shots(b, 0).length, a.shots)
    for (const p of pages) assert.equal(new Set(p.events.map((e) => e.id)).size, p.events.length)
    const [truth, mine] = [a.session.duel.players[1], b.session]
    for (const k of ['ammo', 'fired', 'reloadAge']) assert.equal(truth.gun[k], mine.gun[k])
    for (const k of ['x', 'y', 'z']) assert.ok(Math.abs(truth.p[k] - mine.player[k]) < 0.002, k)
    assert.equal(b.session.stats.repairs, 0)
    for (const m of seen) assert.equal(m.jumps, 0, `worst step ${m.worst}`)
    for (const p of pages) assert.ok(p.session.stats.maxBytes < 3600)
    if (verbose) {
      const q = (list, f) => list.sort((x, y) => x - y)[Math.floor((list.length - 1) * f)]
      console.log(
        label(c), '| ping', pages.map((p) => p.session.ping).join('/'),
        '| display delay', seen.map((m) => Math.round(m.delay / m.frames)).join('/'),
        '| held frames %', seen.map((m) => ((100 * m.held) / m.frames).toFixed(1)).join('/'),
        '| worst step m', seen.map((m) => m.worst.toFixed(3)).join('/'),
        '| repairs', b.session.stats.repairs, 'max', seen[1].repair,
        '| bytes p50', bytes.map((l) => q(l, 0.5)).join('/'), 'max', pages.map((p) => p.session.stats.maxBytes).join('/'),
        '| shots', b.shots + a.shots,
      )
    }
  })

for (const [i, c] of conditions.entries())
  test(`a fight to five agrees on both screens: ${label(c)}`, async () => {
    const { net, a, b, pages } = await live({ ...c, seed: 60 + i })
    a.play = hunt(7 + i)
    b.play = hunt(107 + i)
    const claimed = []
    let grazes = 0
    b.onTick = (shot) => {
      const s = b.session
      if (!shot || s.rival().dead || !cast(s.player, s.gun, shot, s.rival()).part) return
      // Rounding in the packet moves the figure a few millimetres, so a shot
      // that only brushed it can miss the exact pose. Count those apart.
      const exact = a.session.duel.rewind(0, Math.round(s.rival().t * 4) / 4)
      if (cast(s.player, s.gun, shot, exact).part) claimed.push([s.epoch, s.sequence, net.now])
      else grazes++
    }
    assert.ok(await run(net, pages, 200000, () => pages.every((p) => p.session.phase === 'over')), 'finished')
    await run(net, pages, 600)
    assert.deepEqual([...a.session.score], [...b.session.score])
    assert.equal(Math.max(...a.session.score), 5)
    for (const type of ['hit', 'kill', 'point']) {
      const ids = pages.map((p) => p.events.filter((e) => e.type === type).map((e) => e.id))
      assert.deepEqual(ids[0], ids[1], type)
    }
    const hits = [0, 1].map((seat) => a.events.filter((e) => e.type === 'hit' && e.seat === seat).length)
    // Every hit the guest saw must be granted, unless somebody was already dead
    // on the host's clock when that shot arrived.
    const refused = claimed.filter(([epoch, n, when]) => {
      const same = (e) => e.epoch === epoch && e.seat === 1 && e.t === n
      if (a.events.some((e) => e.type === 'hit' && same(e))) return false
      const kill = a.events.find((e) => e.type === 'kill' && e.epoch === epoch)
      return !kill || kill.seen - when > c.delay + 180
    })
    if (c.delay <= 150) assert.equal(refused.length, 0)
    assert.ok(grazes <= 1 + claimed.length * 0.03, `${grazes} grazes`)
    if (verbose) console.log(label(c), '| score', a.session.score.join('-'), '| guest hits seen', claimed.length, 'refused with both alive', refused.length, 'grazes', grazes)
    a.play = b.play = () => ({})
    a.session.setReady()
    await run(net, pages, 1500)
    assert.equal(a.session.phase, 'over')
    b.session.setReady()
    assert.ok(await run(net, pages, 6000, () => pages.every((p) => p.session.phase === 'live')), 'rematch')
    assert.deepEqual([...b.session.score], [0, 0])
  })

test('a friend can join while the host is off sending them the link', async () => {
  const net = new SimNet({ delay: 40 })
  const a = host(net)
  await run(net, [a], 1300)
  a.session.setAway(true)
  a.asleep = true
  const b = guest(net)
  // Longer than the 20 s that used to end the wait.
  await run(net, [b], 40000)
  assert.equal(b.session.link, 'up')
  assert.match(b.session.message, /another window/)
  a.asleep = false
  a.next = net.now
  a.session.setAway(false)
  await run(net, [a, b], 1000)
  a.session.setReady()
  b.session.setReady()
  assert.ok(await run(net, [a, b], 6000, () => b.session.phase === 'live'))
})

test('a host that freezes for a moment does not leave the guest behind for the round', async () => {
  const { net, a, b, pages } = await live({ delay: 35, jitter: 15, rate: 22, seed: 3 })
  a.play = b.play = () => ({ keys: set('KeyA') })
  await run(net, pages, 2000)
  a.next = net.now + 1000
  await run(net, pages, 4000)
  let worst = 0
  await run(net, pages, 3000, () => {
    if (b.session.phase === 'live') worst = Math.max(worst, b.session.unacknowledged)
    return false
  })
  assert.ok(worst < 48, `still ${worst} commands behind`)
})

test('leaving and clicking the same yard again at once gets the seat back', async () => {
  for (const pause of [0, 60, 200, 300]) {
    const net = new SimNet({ delay: 40 })
    const a = host(net)
    const lobby = net.open('bb') // one per page, however often you join
    await run(net, [a], 1300)
    const b = new Page(net, joinDuel(lobby, options(net, 'guest-token', { code: '123456' })))
    assert.ok(await run(net, [a, b], 3000, () => b.session.link === 'up'))
    b.session.leave()
    await run(net, [a], pause)
    const again = new Page(net, joinDuel(lobby, options(net, 'guest-token', { code: '123456' })))
    await run(net, [a, again], 3000)
    assert.equal(again.session.link, 'up', `${pause} ms later`)
    assert.equal(a.session.link, 'up')
  }
})

test('the live link model matches what was measured live', () => {
  const gaps = [],
    trips = []
  for (let seed = 1; seed <= 12; seed++) {
    const net = new SimNet({ ...liveLink, seed })
    const rooms = [net.open('a'), net.open('b')]
    rooms.forEach((room, i) => {
      let last = 0,
        echo = 0,
        heard = 0
      room.onPeers(() => {
        const p = room.peers().find((q) => !q.sameTab)?.presence
        if (!p?.q) return
        if (last) gaps.push(net.now - last)
        last = net.now
        heard = p.q
        if (p.e > echo) trips.push(net.now - (echo = p.e))
      })
      for (let t = 1000 + i * 2; t < 16000; t += 4) net.at(t, () => room.presence({ q: net.now, e: heard }))
    })
    net.advance(16000)
  }
  const q = (list, f) => list.sort((a, b) => a - b)[Math.floor((list.length - 1) * f)]
  const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`)
  near(gaps.length / 12 / 2 / 15, 22.9, 1)
  near(q(gaps, 0.5), 41, 4)
  near(q(gaps, 0.95), 117, 8)
  near(q(trips, 0.5), 107, 8)
  near(q(trips, 0.95), 188, 10)
})

test('a room the platform ends is joined again with the match intact', async () => {
  for (const seat of [0, 1])
    for (const tell of [true, false]) {
      const { net, a, b, pages } = await live({ delay: 40, seed: 2 })
      a.session.duel.score = [3, 2]
      const mine = pages[seat]
      net.refuse = true
      mine.session.room.collapse(tell)
      await run(net, pages, 6000)
      assert.match(mine.session.message, /Reconnecting/)
      assert.equal(mine.session.link, 'stalled')
      net.refuse = false
      assert.ok(await run(net, pages, 15000, () => pages.every((p) => p.session.link === 'up' && p.session.phase === 'live')), `seat ${seat}`)
      assert.deepEqual([...b.session.score], [3, 2])
      assert.equal(a.session.code, '123456')
      // The new label is the one that counts as present.
      assert.ok(pages.every((p) => p.session.listed()))
    }
})

test('a room that stays gone closes the yard and withdraws it from the list', async () => {
  const { net, a, b, pages } = await live({ delay: 40 })
  const visitor = net.open('cc')
  await run(net, pages, 200)
  assert.equal(openYards(visitor).length, 1)
  net.refuse = true
  a.session.room.collapse()
  await run(net, pages, 50000)
  assert.equal(a.session.link, 'stalled')
  await run(net, pages, 15000)
  assert.equal(a.session.link, 'closed')
  assert.match(a.session.message, /Lost the connection/)
  assert.deepEqual(openYards(visitor), [])
  assert.equal(b.session.link, 'joining')
})

test('a refused update is not a lost room, and an old session never touches its successor', async () => {
  const { net, b, pages } = await live({ delay: 40 })
  const { room } = b.session
  const send = room.presence
  room.presence = async () => {
    throw Object.assign(Error('bad'), { code: 'invalid_argument' })
  }
  await run(net, pages, 300)
  room.presence = send
  assert.equal(b.session.room, room)
  // It dies, and the player clicks the yard again before the retry runs.
  room.collapse()
  b.session.leave()
  const lobby = net.members.get('lobby').get('bb')
  const again = new Page(net, joinDuel(lobby, options(net, 'guest-token', { code: '123456' })))
  await run(net, [pages[0], b, again], 4000)
  assert.equal(b.session.link, 'closed')
  assert.equal(again.session.link, 'up')
  assert.equal(again.session.room.closed, false)
})

test('a long sleep on either side keeps the score, and a stranger starts fresh', async () => {
  for (const seat of [0, 1]) {
    const { net, a, b, pages } = await live({ delay: 40, seed: 4 })
    a.session.duel.score = [3, 2]
    await run(net, pages, 500)
    const sleeper = pages[seat],
      peer = seat ? 'bb' : 'aa'
    sleeper.asleep = true
    net.cut.add(peer)
    await run(net, pages, 600000)
    if (seat) assert.match(a.session.message, /dropped out/)
    else assert.match(b.session.message, /Waiting for/)
    sleeper.asleep = false
    sleeper.next = sleeper.last = net.now
    net.cut.delete(peer)
    assert.ok(await run(net, pages, 6000, () => pages.every((p) => p.session.link === 'up')), `seat ${seat}: ${b.session.message}`)
    await run(net, pages, 300)
    for (const p of pages) assert.deepEqual([...p.session.score], [3, 2])
    a.session.setReady()
    b.session.setReady()
    assert.ok(await run(net, pages, 6000, () => pages.every((p) => p.session.phase === 'live')))
  }
  const { net, a, b } = await live({ delay: 40 })
  a.session.duel.score = [1, 4]
  crash(net, b, 'bb')
  await run(net, [a], 25000)
  const stranger = guest(net, 'cc', 'someone-else')
  assert.ok(await run(net, [a, stranger], 3000, () => stranger.session.link === 'up'))
  assert.deepEqual([...stranger.session.score], [0, 0])
  stranger.session.leave()
  await run(net, [a, stranger], 1000)
  const back = guest(net, 'b2')
  assert.ok(await run(net, [a, back], 3000, () => back.session.link === 'up'))
  assert.deepEqual([...back.session.score], [1, 4])
})

test('a patient guest waits for a host who is still loading', async () => {
  const net = new SimNet({ delay: 40 })
  const b = guest(net, 'bb', 'guest-token', { patient: true })
  await run(net, [b], 20000)
  assert.equal(b.session.link, 'joining')
  assert.equal(b.session.message, 'Waiting for the host to come back…')
  const a = host(net, 'aa', { score: [2, 1] })
  assert.ok(await run(net, [a, b], 4000, () => b.session.link === 'up'))
  assert.deepEqual([...b.session.score], [2, 1])
  const alone = guest(new SimNet(), 'bb', 'guest-token', { patient: true })
  await run(alone.net, [alone], 59000)
  assert.equal(alone.session.link, 'joining')
  await run(alone.net, [alone], 2000)
  assert.equal(alone.session.message, 'The host did not come back.')
})

test('a yard run by another build is listed as different', async () => {
  const net = new SimNet()
  const visitor = net.open('cc')
  await net.open('old').presence({ yard: { v: version + 1, code: '222222', gravity: 700, open: 1 } })
  await net.open('odd').presence({ yard: { v: 'x', code: '333333', gravity: 700, open: 1 } })
  net.advance(net.now + 300)
  assert.deepEqual(openYards(visitor), [{ code: '222222', gravity: 700, players: 1, mine: false, differs: true }])
})
