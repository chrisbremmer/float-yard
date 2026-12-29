import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Duel, rewindTicks, contestTicks, starts } from '../src/duel.ts'
import { volumes, wallDistance } from '../src/ballistics.ts'
import { advance as step } from '../src/move.ts'
import { mask, simulate } from '../src/protocol.ts'

const first = 360 // opening countdown, 3 s. Was 240 before rounds got a 'down' phase.
function advance(d, count) {
  for (let i = 0; i < count; ++i) d.step()
  return d.snapshot()
}
function match(gravity = 400, score) {
  const d = new Duel(gravity, score)
  for (const seat of [0, 1]) {
    d.connect(seat)
    d.setReady(seat)
  }
  return d
}
function command(state, seat, extra = {}) {
  const { p, ack } = state.players[seat]
  return {
    n: ack + 1,
    keys: 0,
    press: false,
    trigger: false,
    reload: false,
    yaw: p.yaw,
    pitch: 0,
    // What this shooter sees right now, in the opponent's own timeline.
    view: seat ? state.tick : state.players[1].ack,
    at: state.tick + 1,
    ...extra,
  }
}
function send(d, state, seat, extra = {}) {
  assert.ok(d.receive(seat, state.epoch, [command(state, seat, extra)]))
}
// Both players advance by one command.
function both(d, extras = [{}, {}]) {
  const state = d.snapshot()
  for (const seat of [0, 1]) send(d, state, seat, extras[seat])
  d.step()
  return d.snapshot()
}
// Angles from one player to a part of the other
function sight(from, to, part = 'head') {
  const v = volumes(to).find((v) => v.part === part)
  const x = to.x + v.z * Math.sin(to.yaw) - from.x,
    y = to.y + v.y + v.h / 2 - from.y - from.eye,
    z = to.z + v.z * Math.cos(to.yaw) - from.z
  return { yaw: Math.atan2(-x, -z), pitch: Math.atan2(y, Math.hypot(x, z)) }
}
const target = (state, seat, part) => sight(state.players[seat].p, state.players[1 - seat].p, part)
const visible = (from, to) =>
  volumes(to).every((v) => {
    const { yaw, pitch } = sight(from, to, v.part)
    const d = Math.hypot(to.x + v.z * Math.sin(to.yaw) - from.x, to.z + v.z * Math.cos(to.yaw) - from.z)
    const o = { x: from.x, y: from.y + from.eye, z: from.z }
    return wallDistance(o, { x: -Math.sin(yaw) * d, y: Math.tan(pitch) * d, z: -Math.cos(yaw) * d }) >= 1
  })
// Strafe out from behind the pillar until each stands still in plain sight.
// Which way that is depends on the pair.
function exposed(d) {
  let state = d.snapshot()
  while (state.phase !== 'live') state = advance(d, 1)
  const ways = [['KeyA', 'KeyD'], ['KeyD', 'KeyA'], ['KeyD', 'KeyD'], ['KeyA', 'KeyA']]
  const way = ways.find((keys) => {
    const [a, b] = state.players.map(({ p }, seat) => {
      const q = { ...p }
      for (let i = 0; i < 100; i++) step(q, new Set(i < 50 ? [keys[seat]] : []))
      return q
    })
    return visible(a, b) && visible(b, a)
  })
  for (let i = 0; i < 100; i++) state = both(d, way.map((k) => ({ keys: i < 50 ? mask(new Set([k])) : 0 })))
  assert.ok(visible(state.players[0].p, state.players[1].p) && visible(state.players[1].p, state.players[0].p))
  d.drain()
  return state
}
function win(d, seat = 0) {
  const state = exposed(d)
  const { epoch } = state
  send(d, state, seat, { press: true, ...target(state, seat) })
  let next = advance(d, 1)
  assert.equal(next.phase, 'down')
  assert.ok(next.players[1 - seat].dead)
  const events = d.drain()
  assert.ok(events.some((e) => e.type === 'kill' && e.head && e.seat === seat))
  next = advance(d, 150)
  assert.ok(next.epoch === epoch + 1 || next.phase === 'over')
  return next
}

test('both seats must ready, countdown discards commands, spawn cover stops bullets', () => {
  const d = new Duel(700)
  d.setReady(0)
  assert.deepEqual(d.snapshot().ready, [false, false])
  d.connect(0)
  d.connect(1)
  d.setReady(0)
  assert.equal(advance(d, 120).phase, 'waiting')
  d.setReady(1)
  const frozen = advance(d, first - 2)
  assert.equal(frozen.phase, 'countdown')
  send(d, frozen, 0, { trigger: true, keys: 1 })
  let state = advance(d, 2)
  assert.equal(state.phase, 'live')
  assert.equal(state.players[0].p.gravity, 700)
  assert.equal(state.players[0].ack, 0)
  assert.deepEqual(d.drain(), [])
  for (const seat of [0, 1]) send(d, state, seat, { press: true, ...target(state, seat, 'body') })
  state = advance(d, 1)
  const events = d.drain()
  assert.deepEqual(events.map((e) => e.type), ['shot', 'shot'])
  // Both bullets end on the pillar's opposite faces.
  assert.ok(events.every((e) => Math.abs(Math.abs(e.x - 1.43) - 0.76) < 0.1), JSON.stringify(events))
  assert.deepEqual(state.players.map((f) => f.hp), [100, 100])
  assert.deepEqual(d.drain(), [])
})

test('every pair of starts is hidden, on open sand, faces across and steps out on equal terms', () => {
  for (const gravity of [400, 700, 800])
    for (let n = 0; n < starts.length * 2; n++) {
      const [a, b] = match(gravity, n < 5 ? [n, 0] : [4, 1]).snapshot().players.map((f) => f.p)
      const out = []
      for (const [from, to] of [
        [a, b],
        [b, a],
      ]) {
        // Nothing of either body is visible from the other's eye.
        for (const v of volumes(to))
          for (const side of [-0.5, 0, 0.5])
            for (const up of [0.01, 0.5, 0.99]) {
              const c = Math.cos(to.yaw),
                s = Math.sin(to.yaw)
              const x = to.x + side * v.w * c + v.z * s - from.x,
                y = to.y + v.y + up * v.h - from.y - from.eye,
                z = to.z + v.z * c - side * v.w * s - from.z
              assert.ok(wallDistance({ x: from.x, y: from.y + from.eye, z: from.z }, { x, y, z }) < 1)
            }
        assert.ok(from.ground && from.y === 0 && from.gravity === gravity)
        assert.ok(Math.abs(Math.sin(from.yaw - Math.atan2(from.x - to.x, from.z - to.z))) < 1e-9)
        // Room to move at once, whichever way they go
        for (let i = 0; i < 8; i++) {
          const p = { ...from, yaw: (i * Math.PI) / 4 }
          for (let t = 0; t < 24; t++) step(p, new Set(['KeyW']))
          assert.ok(Math.hypot(p.x - from.x, p.z - from.z) > 0.65)
        }
        // Whoever strafes right sees the other, who stands still, about as soon.
        const p = { ...from }
        let t = 0
        while (!visible(p, to) && t < 240) step(p, new Set(['KeyD'])), t++
        out.push(t)
      }
      assert.ok(out.every((t) => t > 24 && t < 90) && Math.abs(out[0] - out[1]) <= 18, n + ': ' + out)
    }
})

test('six points give each player both ends of every pair', () => {
  const d = match()
  const seen = []
  for (let n = 0; n < 6; n++) {
    const [a, b] = d.snapshot().players.map((f) => f.p)
    seen.push([a.x, a.z].join())
    assert.ok(starts.some((s) => s.flat().sort().join() === [a.x, a.z, b.x, b.z].sort().join()))
    // A host that reloads mid-match deals the same places from the score alone.
    const { score } = d.snapshot()
    assert.deepEqual(new Duel(400, score).snapshot().players.map((f) => f.p), [a, b])
    win(d, n % 2)
  }
  assert.deepEqual([...seen].sort(), starts.flat().map((s) => s.join()).sort())
})

test('malformed commands are refused and old, duplicate and excessive ones cannot accelerate play', () => {
  const d = match()
  const state = advance(d, first)
  const submit = (inputs, epoch = state.epoch) => d.receive(1, epoch, inputs)
  const valid = command(state, 1, { keys: 1, trigger: true })
  for (const bad of [
    { yaw: Infinity },
    { pitch: -2 },
    { keys: 128 },
    { keys: -1 },
    { view: NaN },
    { at: undefined },
    { press: 1 },
    { n: 1.5 },
    { n: 0 },
  ])
    assert.equal(submit([valid, { ...valid, ...bad }]), false)
  assert.equal(submit(Array(121).fill(valid)), false)
  assert.ok(submit([valid], state.epoch - 1))
  assert.equal(advance(d, 1).players[1].ack, 0)
  // Previously commands ran one per tick and overflow was dropped. They now
  // run on arrival, so the bound is total time spent, and nothing is dropped.
  for (let n = 1; n <= 1000; n++) submit([{ ...valid, n }, { ...valid, n }])
  submit([valid])
  // A full second of opening slack, so a host that stutters once doesn't leave
  // the guest behind for good. After that, one command per step.
  assert.equal(advance(d, 1).players[1].ack, 120)
  const later = advance(d, 100).players[1]
  assert.equal(later.ack, 220)
  assert.equal(later.gun.fired, 16) // rounds on commands 1, 15, … 211
  // Nothing arrives after the queue: they stand still, with no invented steps.
  const drained = advance(d, 400).players[1]
  assert.equal(drained.ack, 240)
  assert.deepEqual(advance(d, 200).players[1].p, drained.p)
})

test('a gap is never skipped: the missing command must be sent again', () => {
  const d = match()
  const state = advance(d, first)
  const c = command(state, 1, { keys: 1 })
  d.receive(1, state.epoch, [c, { ...c, n: 3 }])
  assert.equal(advance(d, 1).players[1].ack, 1)
  d.receive(1, state.epoch, [{ ...c, n: 2 }, { ...c, n: 3 }])
  assert.equal(advance(d, 1).players[1].ack, 3)
})

test('any delivery pattern produces exactly the same life as steady delivery', () => {
  const script = Array.from({ length: 480 }, (_, i) => ({
    n: i + 1,
    keys: [1, 9, 24, 26, 34, 2, 0][Math.floor(i / 45) % 7],
    yaw: Math.sin(i / 60) * 2 + 3,
    pitch: Math.cos(i / 40) * 0.3,
    trigger: i % 90 < 40,
    press: i % 90 === 0,
    reload: i === 300,
    view: 0,
    at: 0,
  }))
  function play(deliver) {
    const d = match()
    const { epoch } = advance(d, first)
    let sent = 0
    for (let i = 0; i < 700; i++) {
      const upto = Math.min(script.length, deliver(i))
      if (upto > sent) d.receive(1, epoch, script.slice(sent, upto))
      sent = Math.max(sent, upto)
      d.step()
    }
    return [d.snapshot().players[1], d.drain().map(({ type, t, x, y, z }) => [type, t, x, y, z])]
  }
  const steady = play((i) => i + 1)
  assert.equal(steady[0].ack, 480)
  assert.ok(steady[1].length > 20)
  assert.deepEqual(play((i) => Math.floor(i / 8) * 8), steady) // 15 updates a second
  assert.deepEqual(play((i) => (i > 100 && i < 200 ? 100 : i)), steady) // 830 ms stall
  assert.deepEqual(play((i) => i - (i % 37) - (i % 5)), steady) // irregular
})

test('commands a few ticks early wait for the start and leave no lasting backlog', () => {
  const d = match()
  const state = advance(d, first - 10)
  assert.equal(state.phase, 'countdown')
  const early = Array.from({ length: 9 }, (_, i) => command(state, 1, { n: i + 1, keys: 1 }))
  d.receive(1, state.epoch, early)
  assert.equal(advance(d, 9).players[1].ack, 0)
  assert.equal(advance(d, 1).players[1].ack, 9)
})

test('shared movement and weapon prediction stay equal to authority on valid ordered input', () => {
  for (const seat of [0, 1]) {
    const d = match(800)
    let state = advance(d, first)
    const { p, gun } = state.players[seat]
    assert.equal(mask(new Set(['ControlLeft', 'ShiftRight'])), 96)
    for (let i = 0; i < 375; i++) {
      const input = command(state, seat, { keys: i < 50 ? 24 : 0, trigger: i < 42, reload: i === 60 })
      const shot = simulate(p, gun, input)
      send(d, state, seat, input)
      state = advance(d, 1)
      const events = d.drain()
      assert.deepEqual(state.players[seat].p, p)
      assert.deepEqual(state.players[seat].gun, gun)
      assert.equal(
        events.some((e) => e.type === 'shot'),
        !!shot,
      )
      if (i === 60) assert.ok(events.some((e) => e.type === 'reload'))
    }
    assert.equal(gun.ammo, 24)
  }
})

test('torso damage accumulates over spaced taps', () => {
  const d = match()
  let state = exposed(d)
  for (const hp of [73, 46, 19]) {
    send(d, state, 0, { press: true, ...target(state, 0, 'body') })
    // The rifle settles on its owner's commands, so a tap needs idle ones.
    d.step()
    for (let i = 0; i < 80; i++) state = both(d)
    assert.equal(state.players[1].hp, hp)
    assert.equal(d.drain().find((e) => e.type === 'hit').damage, 27)
  }
  send(d, state, 0, { press: true, ...target(state, 0, 'body') })
  assert.equal(advance(d, 1).phase, 'down')
  assert.deepEqual(advance(d, contestTicks).score, [1, 0])
})

test('the rewind limit covers a 250 ms link', () => assert.equal(rewindTicks, 96))

test('either seat hits what it saw, up to the rewind limit and no further', () => {
  // Was a 125 ms limit. Live delivery shows opponents 200 to 300 ms late, and
  // slow links over 450 ms, so it is now 800 ms, and measured from when each pose was superseded.
  for (const seat of [0, 1])
    for (const late of [12, 30, rewindTicks - 1, rewindTicks + 24]) {
      const d = match()
      let state = exposed(d)
      const enemy = 1 - seat
      const view = seat ? state.tick : state.players[1].ack
      const seen = target(state, seat)
      // The enemy runs back behind cover while the shooter stands still.
      for (let i = 0; i < late; i++) {
        send(d, state, enemy, { keys: enemy ? 2 : 8 })
        state = advance(d, 1)
      }
      send(d, state, seat, { press: true, view, ...seen })
      state = advance(d, 1)
      assert.equal(state.players[enemy].dead, late < rewindTicks, `seat ${seat}, ${late} ticks late`)
    }
})

test('a target that stood still is hittable however old its last command is', () => {
  const d = match()
  let state = exposed(d)
  const { view } = command(state, 0)
  state = advance(d, 600) // the guest sent nothing for five seconds
  send(d, state, 0, { press: true, view, ...target(state, 0) })
  assert.ok(advance(d, 1).players[1].dead)
})

test('a fractional view rewinds between recorded poses', () => {
  // Aim at the leading edge of a runner so that a third of a tick decides it.
  const outcomes = [0, 0.5, 1].map((f) => {
    const d = match()
    let state = exposed(d)
    for (let i = 0; i < 20; i++) {
      send(d, state, 1, { keys: 2 })
      state = advance(d, 1)
    }
    const [a, b] = d.poses(1, state.players[1].ack - 2)
    const mid = { ...a, x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }
    const s = sight(state.players[0].p, mid)
    send(d, state, 0, { press: true, view: a.t + f, ...s })
    d.step()
    const hit = d.drain().find((e) => e.type === 'hit' && e.head)
    assert.ok(hit)
    return hit
  })
  assert.ok(Math.hypot(outcomes[0].x - outcomes[2].x, outcomes[0].z - outcomes[2].z) > 0.02)
  const half = (outcomes[0].z + outcomes[2].z) / 2
  assert.ok(Math.abs(outcomes[1].z - half) < 0.004)
})

// Guest fires at `guest`, host at `host`, both ticks after exposure. The
// guest's packet lands `uplink` ticks after it was fired.
function contest(host, guest, uplink) {
  const d = match()
  const start = exposed(d)
  const [hostAim, guestAim] = [target(start, 0), target(start, 1)]
  const shots = []
  let state = start
  const last = Math.max(host, guest + uplink)
  for (let i = 1; i <= last; i++) {
    state = d.snapshot()
    if (i === host) send(d, state, 0, { press: true, ...hostAim, view: start.players[1].ack })
    if (i === guest + uplink)
      send(d, state, 1, { press: true, ...guestAim, view: start.tick, at: start.tick + guest })
    d.step()
    shots.push(...d.drain())
  }
  const down = d.snapshot()
  state = advance(d, contestTicks)
  return { score: state.score, down, events: [...shots, ...d.drain()] }
}

test('the earlier lethal shot wins in either arrival order', () => {
  // Host's kill lands first, but the guest had already fired.
  const late = contest(30, 10, 24)
  assert.deepEqual(late.score, [0, 1])
  // Both bodies fell: each saw a true kill. Only the point tells them apart.
  assert.deepEqual(late.down.players.map((f) => f.hp), [0, 0])
  assert.equal(late.events.filter((e) => e.type === 'kill').length, 2)
  assert.deepEqual(late.events.filter((e) => e.type === 'point').map((e) => [e.seat, e.draw]), [[1, undefined]])
  // Host fired first, guest's answer was issued after dying: never simulated.
  const answer = contest(10, 20, 12)
  assert.deepEqual(answer.score, [1, 0])
  assert.equal(answer.down.players[0].hp, 100)
  assert.equal(answer.events.filter((e) => e.type === 'shot').length, 1)
  // Guest's kill lands before the host pulls the trigger.
  const beaten = contest(30, 5, 10)
  assert.deepEqual(beaten.score, [0, 1])
  assert.equal(beaten.down.players[1].hp, 100)
})

test('simultaneous lethal shots replay the point', () => {
  // Was exact-tick only. Clock estimates are only good to a few ticks.
  for (const [host, guest] of [[10, 10], [14, 8]]) {
    const { score, events } = contest(host, guest, 12)
    assert.deepEqual(score, [0, 0])
    assert.equal(events.filter((e) => e.type === 'kill' && e.head).length, 2)
    assert.equal(events.find((e) => e.type === 'point').draw, true)
  }
  assert.deepEqual(contest(15, 8, 12).score, [0, 1])
  // The margin is the same on both sides, or near-ties would favour the host.
  assert.deepEqual(contest(10, 16, 12).score, [0, 0])
  assert.deepEqual(contest(10, 17, 12).score, [1, 0])
})

test('a guest cannot backdate a shot past the rewind limit or its own last command', () => {
  const d = match()
  let state = exposed(d)
  const shot = { press: true, view: state.tick, ...target(state, 1) }
  send(d, state, 1, {}) // current command
  state = advance(d, 1)
  for (let i = 0; i < 20; i++) state = advance(d, 1)
  send(d, state, 0, { press: true, ...target(state, 0) })
  state = advance(d, 1)
  send(d, state, 1, { ...shot, at: 0 })
  state = advance(d, contestTicks)
  // Clamped to its previous command, which still precedes the host's shot.
  assert.deepEqual(state.score, [0, 1])
})

test('after the verdict the winner may move but nobody can be hurt', () => {
  const d = match()
  let state = exposed(d)
  send(d, state, 0, { press: true, ...target(state, 0) })
  state = advance(d, contestTicks + 1)
  assert.deepEqual(state.score, [1, 0])
  const before = state.players[0].p.x
  const fallen = state.players[1].p
  for (let i = 0; i < 60; i++) state = both(d, [{ keys: 1, trigger: true }, { keys: 1, trigger: true }])
  assert.ok(Math.abs(state.players[0].p.x - before) > 0.5)
  assert.deepEqual(state.players[1].p, fallen)
  assert.equal(state.players[0].hp, 100)
})

test('pause replays the point with sides and score intact', () => {
  const d = match()
  win(d)
  const sides = d.snapshot().players.map((f) => f.p.x)
  for (const when of [10, 200]) {
    advance(d, when)
    const { epoch } = d.snapshot()
    d.pause(true)
    const held = advance(d, 1000)
    assert.equal(held.phase, 'paused')
    assert.equal(held.epoch, epoch)
    d.pause(false)
    const back = d.snapshot()
    assert.equal(back.phase, 'countdown')
    assert.equal(back.epoch, epoch + 1)
    assert.deepEqual(back.score, [1, 0])
    assert.deepEqual(back.players.map((f) => f.p.x), sides)
  }
  const idle = new Duel()
  idle.pause(true)
  assert.equal(idle.snapshot().phase, 'waiting')
})

test('a pause cannot take back a kill, and a trade stays a draw', () => {
  for (const seat of [0, 1])
    for (const score of [[0, 0], [4, 4]]) {
      const d = match(400, score)
      const state = exposed(d)
      const { epoch } = state
      send(d, state, seat, { press: true, ...target(state, seat) })
      assert.equal(advance(d, 1).phase, 'down')
      d.pause(true) // the loser hides within 0.3 s of dying
      const won = [...score]
      won[seat]++
      assert.deepEqual(d.snapshot().score, won)
      assert.equal(d.snapshot().phase, score[0] ? 'over' : 'paused')
      d.pause(true)
      d.pause(false)
      assert.deepEqual(d.snapshot().score, won)
      assert.equal(d.snapshot().epoch, score[0] ? epoch : epoch + 1)
      assert.equal(d.drain().filter((e) => e.type === 'point').length, 1)
    }
  const d = match(400, [4, 4])
  const state = exposed(d)
  for (const seat of [0, 1]) send(d, state, seat, { press: true, ...target(state, seat) })
  assert.deepEqual(advance(d, 1).players.map((f) => f.dead), [true, true])
  d.pause(true)
  assert.equal(d.snapshot().phase, 'paused')
  assert.deepEqual(d.snapshot().score, [4, 4])
  assert.equal(d.drain().find((e) => e.type === 'point').draw, true)
})

test('pausing after the deciding point still ends the match', () => {
  const d = match(400, [4, 0])
  const state = exposed(d)
  send(d, state, 0, { press: true, ...target(state, 0) })
  assert.deepEqual(advance(d, contestTicks + 2).score, [5, 0])
  d.pause(true)
  assert.equal(d.snapshot().phase, 'over')
})

test('alternate sides, reconnect with score intact, finish five and require two rematch votes', () => {
  const d = match()
  const side = d.snapshot().players[0].p.x
  const next = win(d)
  assert.ok(side * next.players[0].p.x < 0)
  d.disconnect(1)
  assert.equal(advance(d, 500).phase, 'waiting')
  d.connect(1)
  for (const seat of [0, 1]) d.setReady(seat)
  assert.deepEqual(d.snapshot().score, [1, 0])
  for (let n = 2; n <= 5; n++) {
    const state = win(d)
    assert.deepEqual(state.score, [n, 0])
    assert.equal(state.phase, n === 5 ? 'over' : 'countdown')
  }
  d.setReady(0)
  assert.equal(advance(d, 500).phase, 'over')
  d.setReady(1)
  const fresh = d.snapshot()
  assert.deepEqual(fresh.score, [0, 0])
  assert.equal(fresh.phase, 'countdown')
  assert.equal(fresh.players[1].hp, 100)
  // A finished score left behind by a departure doesn't end the next match.
  const stale = match(400, [5, 3])
  assert.deepEqual(stale.snapshot().score, [0, 0])
})

test('twenty consecutive matches stay bounded, with unique event ids', () => {
  const d = match()
  const size = () => JSON.stringify(d).length // everything the Duel retains
  let early,
    lastId = 0
  const wins = [0, 0]
  for (let m = 0; m < 20; m++) {
    const seat = m % 2
    for (let i = 0; i < 5; i++) win(d, seat)
    const state = d.snapshot()
    assert.equal(state.phase, 'over')
    assert.equal(state.score[seat], 5)
    wins[seat]++
    for (const e of d.drain()) {
      assert.ok(e.id > lastId)
      lastId = e.id
    }
    // Compare like with like: the same seat won two matches ago.
    if (m === 2) early = size()
    if (m > 2 && !seat) assert.ok(size() < early * 1.1, 'state grew from ' + early + ' to ' + size())
    d.setReady(0)
    d.setReady(1)
  }
  assert.deepEqual(wins, [10, 10])
  // Nobody draining, nobody sending: still bounded.
  const state = exposed(d)
  const c = command(state, 0, { trigger: true })
  for (let i = 0; i < 20000; i++) {
    d.receive(0, state.epoch, [{ ...c, n: c.n + i, reload: i % 400 === 399 }])
    d.step()
  }
  assert.ok(d.drain().length <= 256)
  assert.ok(d.poses(0, -1).length <= 300)
})

test('random garbage never throws and never corrupts the match', () => {
  let seed = 7
  const rand = () => (seed = Math.imul(16807, seed) >>> 0) / 4294967296
  const junk = [undefined, null, NaN, Infinity, -1, 0, 1, 1e308, '', 'KeyW', true, false, [], {}, 2 ** 53]
  const pick = (a) => a[Math.floor(rand() * a.length)]
  const d = match()
  let state = advance(d, first)
  for (let i = 0; i < 20000; i++) {
    const base = command(state, pick([0, 1]), { view: rand() * 1e4, at: rand() * 1e4 })
    const inputs = Array.from({ length: Math.floor(rand() * 4) }, (_, k) => {
      const c = { ...base, n: base.n + k, yaw: rand() * 7, trigger: rand() < 0.5, keys: Math.floor(rand() * 128) }
      if (rand() < 0.4) c[pick(Object.keys(c))] = pick(junk)
      return rand() < 0.1 ? pick(junk) : c
    })
    const result = d.receive(
      rand() < 0.9 ? pick([0, 1]) : pick(junk),
      rand() < 0.8 ? state.epoch : pick(junk),
      rand() < 0.9 ? inputs : pick(junk),
    )
    assert.equal(typeof result, 'boolean')
    if (rand() < 0.01) d.pause(rand() < 0.5)
    d.step()
    state = d.snapshot()
    if (state.phase === 'over' || state.phase === 'paused') {
      d.pause(false)
      d.setReady(0)
      d.setReady(1)
    }
    for (const f of state.players) {
      assert.ok([f.p.x, f.p.y, f.p.z, f.p.vx, f.p.vy, f.p.vz, f.hp].every(Number.isFinite))
      assert.ok(f.hp >= 0 && f.hp <= 100 && Math.abs(f.p.x) <= 20)
    }
  }
})
