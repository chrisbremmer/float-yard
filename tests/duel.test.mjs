import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Duel, wallDistance } from '../src/duel.ts'
import { mask, simulate } from '../src/protocol.ts'

const ready = { type: 'ready' }
function advance(d, count) {
  for (let i = 0; i < count; ++i) d.step()
  return d.snapshot()
}
function match(gravity = 400) {
  const d = new Duel(gravity)
  for (const seat of [0, 1]) {
    d.connect(seat)
    d.receive(seat, ready)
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
    view: state.tick,
    ...extra,
  }
}
function send(d, state, seat, extra = {}) {
  const inputs = [command(state, seat, extra)]
  assert.ok(d.receive(seat, { type: 'input', epoch: state.epoch, inputs }))
}
function exposed(d) {
  let state = advance(d, 240)
  assert.equal(state.phase, 'live')
  for (let i = 0; i < 90; i++) {
    for (const seat of [0, 1]) {
      const right = state.players[seat].p.x > 0
      send(d, state, seat, { keys: i >= 48 ? 0 : right ? 2 : 8 })
    }
    state = advance(d, 1)
  }
  return state
}
function win(d) {
  const state = exposed(d)
  send(d, state, 0, { press: true })
  const result = advance(d, 1)
  assert.ok(result.events.some((e) => e.type === 'hit' && e.head && e.seat === 0))
  return result
}

test('both seats must ready, countdown discards commands, spawn cover stops bullets', () => {
  const d = new Duel(700)
  assert.equal(d.receive(0, ready), false)
  d.connect(0)
  d.connect(1)
  d.receive(0, ready)
  assert.equal(advance(d, 120).phase, 'waiting')
  d.receive(1, ready)
  const frozen = advance(d, 239)
  assert.equal(frozen.phase, 'countdown')
  send(d, frozen, 0, { trigger: true, keys: 1 })
  const state = advance(d, 1)
  assert.equal(state.phase, 'live')
  assert.equal(state.players[0].p.gravity, 700)
  assert.equal(state.players[0].ack, 0)
  assert.deepEqual(state.events, [])
  send(d, state, 0, { press: true })
  const result = advance(d, 1)
  assert.equal(result.events.length, 1)
  assert.equal(result.events[0].type, 'shot')
  assert.ok(Math.abs(result.events[0].x - 0.67) < 0.02)
  assert.equal(result.players[1].hp, 100)
  assert.deepEqual(d.snapshot().events, [])
})

test('slope, ground and sight port occlude only where solid', () => {
  const down = { x: 0, y: -1, z: 0 },
    forward = { x: 0, y: 0, z: -1 }
  assert.ok(Math.abs(wallDistance({ x: -5.75, y: 10, z: -27.1 }, down) - 8.525) < 1e-6)
  assert.equal(wallDistance({ x: 0, y: 5, z: -18 }, down), 5)
  assert.equal(wallDistance({ x: 5.05, y: 4, z: -32 }, forward), Infinity)
  assert.ok(wallDistance({ x: 5.05, y: 5.5, z: -32 }, forward) < 3)
})

test('malformed packets are refused and old, duplicate and excessive inputs cannot accelerate play', () => {
  const d = match()
  const state = advance(d, 240)
  function submit(inputs, epoch = state.epoch) {
    return d.receive(0, { type: 'input', epoch, inputs })
  }
  const valid = command(state, 0, { keys: 1, trigger: true })
  for (const bad of [
    { yaw: Infinity },
    { pitch: -2 },
    { keys: 128 },
    { keys: -1 },
    { view: NaN },
    { press: 1 },
    { n: 1.5 },
    { n: 0 },
  ]) {
    assert.equal(submit([valid, { ...valid, ...bad }]), false)
  }
  assert.equal(submit(Array(17).fill(valid)), false)
  submit([valid], state.epoch - 1)
  assert.equal(advance(d, 1).players[0].ack, 0)
  for (let n = 1; n <= 1000; n++) submit([{ ...valid, n }])
  submit([valid])
  const first = advance(d, 1).players[0]
  assert.ok(Math.abs(first.p.x - state.players[0].p.x) <= 0.051)
  assert.equal(first.gun.fired, 1)
  const last = advance(d, 120).players[0]
  assert.equal(last.ack, 1000)
  assert.equal(last.gun.fired, 2)
  assert.equal(last.p.vx, 0)
})

test('shared movement and weapon prediction stay equal to authority on valid ordered input', () => {
  const d = match(800)
  let state = advance(d, 240)
  const { p, gun } = state.players[0]
  assert.equal(mask(new Set(['ControlLeft', 'ShiftRight'])), 96)
  for (let i = 0; i < 375; i++) {
    const input = command(state, 0, { keys: i < 50 ? 24 : 0, trigger: i < 42, reload: i === 60 })
    const shot = simulate(p, gun, input)
    send(d, state, 0, input)
    state = advance(d, 1)
    assert.deepEqual(state.players[0].p, p)
    assert.deepEqual(state.players[0].gun, gun)
    assert.equal(
      state.events.some((e) => e.type === 'shot'),
      !!shot,
    )
    if (i === 60) assert.ok(state.events.some((e) => e.type === 'reload'))
  }
  assert.equal(gun.ammo, 24)
})

test('torso damage accumulates over spaced taps', () => {
  const d = match()
  let state = exposed(d)
  for (const hp of [73, 46, 19]) {
    send(d, state, 0, { press: true, pitch: -0.022 })
    state = advance(d, 80)
    assert.equal(state.players[1].hp, hp)
    assert.equal(state.events.find((e) => e.type === 'hit').damage, 27)
  }
  send(d, state, 0, { press: true, pitch: -0.022 })
  assert.deepEqual(advance(d, 1).score, [1, 0])
})

test('rewind can recover a recent sight line but never an old one', () => {
  for (const late of [12, 36]) {
    const d = match()
    let state = exposed(d)
    const view = state.tick
    for (let i = 0; i < late; i++) {
      send(d, state, 1, { keys: 2 })
      state = advance(d, 1)
    }
    send(d, state, 0, { press: true, view })
    assert.deepEqual(advance(d, 1).score, [late === 12 ? 1 : 0, 0])
  }
})

test('simultaneous lethal shots replay the point', () => {
  const d = match()
  const state = exposed(d)
  for (const seat of [0, 1]) send(d, state, seat, { press: true })
  const result = advance(d, 1)
  assert.equal(result.events.filter((e) => e.head).length, 2)
  assert.deepEqual(result.score, [0, 0])
  assert.equal(result.epoch, state.epoch + 1)
})

test('alternate sides, reconnect with score intact, finish five and require two rematch votes', () => {
  const d = match()
  const first = win(d)
  assert.ok(first.players[0].p.x > 0)
  d.disconnect(1)
  assert.equal(advance(d, 500).phase, 'waiting')
  d.connect(1)
  for (const seat of [0, 1]) d.receive(seat, ready)
  assert.deepEqual(d.snapshot().score, [1, 0])
  for (let n = 2; n <= 5; n++) {
    const state = win(d)
    assert.deepEqual(state.score, [n, 0])
    assert.equal(state.phase, n === 5 ? 'over' : 'countdown')
  }
  d.receive(0, ready)
  assert.equal(advance(d, 500).phase, 'over')
  d.receive(1, ready)
  const fresh = d.snapshot()
  assert.deepEqual(fresh.score, [0, 0])
  assert.equal(fresh.phase, 'countdown')
  assert.equal(fresh.players[1].hp, 100)
})
