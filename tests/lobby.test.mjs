import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blank, describe, digits, follow, spaced } from '../src/lobby.ts'
import { duration, render, spatial } from '../src/audio.ts'

const session = (extra = {}) => ({
  seat: 0, code: '482913', gravity: 400, link: 'up', message: '', phase: 'waiting', remaining: 0,
  score: [0, 0], hp: [100, 100], ready: [false, false], rivalAway: false, ping: 118, rate: 15, ...extra,
})
const state = (extra = {}) => ({ online: 'yes', note: '', yards: [], session: null, captured: false, ...extra })
const inYard = (extra) => describe(state({ session: session(extra) }))

test('codes survive spaces, words and overlong pastes', () => {
  assert.equal(digits('code: 482 913 now'), '482913')
  assert.equal(digits('4829131234'), '482913')
  assert.equal(spaced('482913'), '482 913')
  assert.equal(spaced('48'), '48')
})

test('no online room leaves one plain line and nothing to press', () => {
  const v = describe(state({ online: 'no' }))
  assert.ok(v.line && !v.browse && !v.ready && !v.leave)
  assert.equal(describe(state({ online: 'no', note: 'Sign in to duel.' })).line, 'Sign in to duel.')
  assert.equal(describe(state({ online: 'connecting' })).browse, false)
})

test('ready is offered once, only with somebody in the other seat', () => {
  assert.equal(inYard({ link: 'waiting' }).canReady, false)
  assert.match(inYard({ link: 'waiting' }).seats, /empty seat/)
  assert.equal(inYard({}).canReady, true)
  assert.equal(inYard({ ready: [true, false] }).canReady, false)
  assert.equal(inYard({ phase: 'live' }).ready, '')
})

test('result and rematch are told from this seat', () => {
  assert.equal(inYard({ phase: 'over', score: [5, 3] }).title, 'YOU WIN')
  const guest = inYard({ phase: 'over', score: [5, 3], seat: 1, ready: [true, false] })
  assert.equal(guest.title, 'YOU LOSE')
  assert.match(guest.seats, /YOU 3 : 5 RIVAL/)
  assert.match(guest.line, /wants a rematch/)
  assert.deepEqual([guest.ready, guest.canReady], ['REMATCH', true])
})

test('the result lists who won each point, and says nothing it did not see', () => {
  const play = (scores, seat) => {
    const past = blank(),
      s = session({ seat, phase: 'live' })
    for (const score of scores) follow(past, Object.assign(s, { score }))
    return describe(state({ session: Object.assign(s, { phase: 'over' }) }), past).seats
  }
  const match = [[0, 0], [1, 0], [1, 0], [1, 1], [2, 1], [3, 1], [4, 1], [5, 1]]
  assert.match(play(match, 0), /Points W L W W W W$/)
  assert.match(play(match, 1), /Points L W L L L L$/)
  assert.match(play([...match, [0, 0], [0, 1]], 0), /Points L$/) // a rematch starts over
  assert.doesNotMatch(play([[3, 1], [4, 1], [5, 1]], 0), /Points/) // joined the record late
})

test('a rival who left is told apart from one who never came', () => {
  const past = blank(),
    s = session({ link: 'waiting' })
  follow(past, s)
  assert.match(describe(state({ session: s }), past).line, /types the code/)
  follow(past, Object.assign(s, { link: 'up' }))
  follow(past, Object.assign(s, { link: 'waiting' }))
  assert.match(describe(state({ session: s }), past).line, /rival left/)
  follow(past, session({ link: 'waiting' }))
  assert.equal(past.left, false)
})

test('a failed join is not called a disconnection, and one button calls the player', () => {
  assert.equal(inYard({ link: 'closed' }).title, 'NOT CONNECTED')
  assert.equal(inYard({ link: 'closed', phase: 'live' }).title, 'DISCONNECTED')
  assert.equal(inYard({ link: 'waiting' }).ready, 'NO RIVAL YET')
  assert.match(inYard({ ready: [false, true] }).line, /Press READY/)
})

test('every link and phase has a way out, and session messages win', () => {
  for (const link of ['joining', 'waiting', 'up', 'stalled', 'closed'])
    for (const phase of ['waiting', 'countdown', 'live', 'down', 'over', 'paused']) {
      const v = inYard({ link, phase, message: 'Exact words' })
      assert.ok(v.leave)
      assert.equal(v.line, 'Exact words')
      assert.equal(v.phase, phase)
    }
})

test('rival sounds pan to the correct ear and fade with sensible reach', () => {
  const me = { x: 0, z: 0, yaw: 0 }
  assert.ok(spatial('shot', me, { x: 10, z: 0 }).pan > 0.8)
  assert.ok(spatial('shot', { ...me, yaw: Math.PI }, { x: 10, z: 0 }).pan < -0.8)
  // A quarter turn left puts what was on the left dead ahead.
  assert.ok(Math.abs(spatial('shot', { ...me, yaw: Math.PI / 2 }, { x: -10, z: 0 }).pan) < 1e-9)
  const at = (id, z) => spatial(id, me, { x: 0, z })
  assert.ok(at('shot', -40).gain > 0.55)
  assert.ok(at('step', -5).gain > 0.5)
  assert.ok(at('step', -15).gain < 0.35)
  assert.equal(at('step', -22).gain, 0)
  assert.ok(at('shot', -40).cutoff < at('shot', -5).cutoff)
  assert.ok(at('shot', 10).cutoff < at('shot', -10).cutoff)
  assert.ok(Number.isFinite(at('shot', 0).pan))
})

// Nobody can listen in CI. Check that every clip is finite, audible, bounded and ends quietly.
test('synthesized clips are finite, bounded and distinct', (t) => {
  const ctx = {
    createBuffer: (_, length) => {
      const data = new Float32Array(length)
      return { getChannelData: () => data }
    },
  }
  const clip = (id, variant = 0) => render(ctx, id, variant).getChannelData(0)
  const loud = (d) => Math.sqrt(d.reduce((n, x) => n + x * x, 0) / d.length)
  for (const id of Object.keys(duration)) {
    for (let v = 0; v < 4; v++) {
      const d = clip(id, v)
      const peak = d.reduce((n, x) => Math.max(n, Math.abs(x)), 0)
      assert.ok(d.every(Number.isFinite), id)
      assert.ok(peak > 0.05 && peak < 0.9, id + ' peak ' + peak)
      assert.ok(Math.abs(d.at(-1)) < 1e-6, id + ' ends with a click')
      const tail = d.slice(-160).reduce((n, x) => Math.max(n, Math.abs(x)), 0)
      assert.ok(tail < 0.06, id + ' cut off at ' + tail)
      if (!v) t.diagnostic(`${id} ${(d.length / 32).toFixed(0)} ms peak ${peak.toFixed(2)} rms ${loud(d).toFixed(3)}`)
    }
  }
  assert.ok(loud(clip('hurthead').slice(6000)) > 4 * loud(clip('hurt').slice(6000)))
})
