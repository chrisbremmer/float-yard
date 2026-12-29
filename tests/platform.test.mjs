import test from 'node:test'
import assert from 'node:assert/strict'
import { LocalRoom, conditions, local, openRoom } from '../src/platform.ts'

const clean = { delay: 0, jitter: 0, loss: 0, rate: 14.5 }
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let serial = 0
function pair(t, link = clean) {
  const name = 'test-' + process.pid + '-' + serial++
  const rooms = [new LocalRoom(name, link), new LocalRoom(name, link)]
  t.after(() => Promise.all(rooms.map((r) => r.leave())))
  return rooms
}
const other = (room) => room.peers().find((p) => !p.sameTab)

test('no runtime outside development explains itself, and null is not a crash', async (t) => {
  assert.equal(local, false)
  await assert.rejects(openRoom(), /shared Claude Artifact/)
  t.after(() => delete globalThis.claude)
  globalThis.claude = { use: async () => null }
  await assert.rejects(openRoom(), /Sign in to Claude/)
  const room = {}
  globalThis.claude = { use: async (name) => (assert.equal(name, 'room'), room) }
  assert.equal(await openRoom(), room)
})

test('peers include this page once, and labels carry into named rooms', async (t) => {
  const [a, b] = pair(t)
  const [x, y] = await Promise.all([a.join('duel-123456'), b.join('duel-123456')])
  await wait(250)
  for (const [lobby, room] of [[a, x], [b, y]]) {
    assert.equal('peer' in room, false)
    assert.equal(room.peers().length, 2)
    const me = room.peers().filter((p) => p.sameTab)
    assert.equal(me.length, 1)
    assert.equal(me[0].peer, lobby.peers().find((p) => p.sameTab).peer)
  }
  await x.presence({ here: 1 })
  await wait(200)
  assert.deepEqual(other(y).presence, { here: 1 })
  assert.deepEqual(other(b).presence, {})
  await assert.rejects(a.join('Bad Name'), { code: 'invalid_argument' })
})

test('presence merges, null removes, and an oversized patch changes nothing', async (t) => {
  const [a, b] = pair(t)
  await a.presence({ keep: 1, drop: 2 })
  await a.presence({ drop: null })
  await assert.rejects(a.presence({ big: 'x'.repeat(4096) }), { code: 'invalid_argument' })
  await wait(250)
  assert.deepEqual(other(b).presence, { keep: 1 })
  assert.deepEqual(a.peers().find((p) => p.sameTab).presence, { keep: 1 })
})

test('fast updates coalesce to the relay rate and only ever move forward', async (t) => {
  const [a, b] = pair(t)
  await wait(150)
  const seen = []
  b.onPeers(({ updated }) => updated.forEach((p) => !p.sameTab && seen.push(p.presence.n)))
  const start = performance.now()
  let n = 0
  while (performance.now() - start < 1000) {
    await a.presence({ n: ++n })
    await wait(5)
  }
  await wait(150)
  assert.ok(seen.length >= 8 && seen.length <= 18, 'delivered ' + seen.length)
  assert.deepEqual(seen, [...seen].sort((p, q) => p - q))
  assert.equal(seen.at(-1), n)
})

test('emits skip the relay batch, echo to the sender and respect total loss', async (t) => {
  const [a, b] = pair(t)
  const heard = []
  for (const room of [a, b]) room.on('moment', (m) => heard.push([m.sameTab, m.data]))
  await a.emit('moment', { shot: 1 })
  await wait(40)
  assert.deepEqual(heard.sort(), [[false, { shot: 1 }], [true, { shot: 1 }]])
  const [c, d] = pair(t, { ...clean, loss: 100 })
  await c.presence({ n: 1 })
  await wait(200)
  assert.equal(other(d), undefined)
})

test('leaving is announced and later calls are refused', async (t) => {
  const [a, b] = pair(t)
  await wait(200)
  const left = []
  b.onPeers((change) => left.push(...change.left))
  await wait(40) // the first delivery presents the room, without departures
  await a.leave()
  await wait(60)
  assert.equal(left.length, 1)
  assert.equal(b.peers().length, 1)
  await assert.rejects(a.presence({ n: 1 }), { code: 'invalid_argument' })
})

test('link settings are clamped', () => {
  assert.deepEqual(conditions(''), clean)
  assert.deepEqual(conditions('?delay=75&jitter=20&loss=500&rate=0'), { delay: 75, jitter: 20, loss: 100, rate: 1 })
  assert.deepEqual(conditions('?delay=nope'), clean)
})
