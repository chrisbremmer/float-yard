import test from 'node:test'
import assert from 'node:assert/strict'
import { Net } from '../src/net.ts'
import { Duel } from '../src/duel.ts'
import { simulate } from '../src/protocol.ts'

const room = '0123456789abcdef'.repeat(2)
const storage = new Map()
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: {
    getItem: (key) => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
  },
})
globalThis.location = { href: 'https://yard.example/play#invite' }
class Socket {
  static last
  sent = []
  readyState = 1
  bufferedAmount = 0
  constructor(url) {
    this.url = url
    Socket.last = this
  }
  close() {
    this.readyState = 3
  }
  send(encoded) {
    this.sent.push(JSON.parse(encoded))
  }
  receive(packet) {
    this.onmessage({ data: JSON.stringify(packet) })
  }
  welcome(seat = 0) {
    this.onopen()
    this.receive({ type: 'welcome', seat })
  }
}
globalThis.WebSocket = Socket
function live() {
  const duel = new Duel()
  for (const seat of [0, 1]) {
    duel.connect(seat)
    duel.receive(seat, { type: 'ready' })
  }
  for (let i = 0; i < 240; i++) duel.step()
  return duel.snapshot()
}

test('seat stays private across reload and queued ready waits for welcome', (t) => {
  const net = new Net(room, 400)
  t.after(() => net.close())
  const socket = Socket.last
  net.ready()
  assert.equal(socket.sent.length, 0)
  socket.welcome(1)
  assert.equal(socket.url, 'wss://yard.example/duel')
  assert.equal(net.seat, 1)
  const [join, ping, ready] = socket.sent
  assert.match(join.token, /^[a-f0-9]{32}$/)
  assert.deepEqual(join, { type: 'join', room, gravity: 400, token: join.token })
  assert.equal(ping.type, 'ping')
  assert.equal(ready.type, 'ready')
  net.close()
  const reload = new Net(room, 400, 'https://server.example/duel')
  t.after(() => reload.close())
  Socket.last.welcome(1)
  assert.equal(Socket.last.url, 'wss://server.example/duel')
  assert.equal(Socket.last.sent[0].token, join.token)
})

test('replay only unacknowledged input, preserve camera and reset on respawn', (t) => {
  const net = new Net(room, 400)
  t.after(() => net.close())
  const socket = Socket.last
  socket.welcome()
  const state = live()
  const player = net.player,
    gun = net.gun
  socket.receive(state)
  const keys = new Set(['KeyW'])
  assert.ok(net.tick(keys, true, true, false))
  const first = socket.sent.at(-1).inputs[0]
  assert.equal(first.n, 1)
  net.tick(keys, true, false, false)
  net.tick(keys, true, false, false)
  const predicted = { ...player },
    predictedGun = { ...gun }
  const f = state.players[0]
  simulate(f.p, f.gun, first)
  f.ack = 1
  state.tick++
  player.yaw += 0.2
  socket.receive(state)
  assert.equal(net.player, player)
  assert.equal(net.gun, gun)
  assert.deepEqual({ ...gun }, predictedGun)
  assert.deepEqual({ ...player }, { ...predicted, yaw: predicted.yaw + 0.2 })
  const reset = live()
  reset.epoch++
  reset.phase = 'countdown'
  socket.receive(reset)
  assert.deepEqual(player, reset.players[0].p)
  assert.equal(gun.fired, 0)
  assert.equal(net.tick(keys, true, true, false), undefined)
  reset.phase = 'live'
  socket.receive(reset)
  net.tick(keys, true, true, false)
  assert.equal(socket.sent.at(-1).inputs[0].n, 1)
})

test('interpolate between snapshots through the shortest yaw arc', (t) => {
  const net = new Net(room, 400)
  t.after(() => net.close())
  const socket = Socket.last
  socket.welcome()
  const state = live()
  const rival = state.players[1].p
  rival.x = 0
  rival.yaw = Math.PI - 0.1
  socket.receive(state)
  state.tick += 12
  rival.x = 1
  rival.yaw = -Math.PI + 0.1
  socket.receive(state)
  net.update(0.05)
  const remote = net.remote()
  assert.ok(remote.x > 0.4 && remote.x < 0.6)
  assert.ok(Math.abs(remote.yaw - Math.PI) < 0.025)
  net.tick(new Set(), true, true, false)
  assert.equal(socket.sent.at(-1).inputs[0].view, state.tick - 6)
})

test('resume after either seat drops, ignore stale packets and honor seat takeover', async (t) => {
  const net = new Net(room, 400)
  t.after(() => net.close())
  const first = Socket.last
  first.welcome()
  const state = live()
  first.receive(state)
  first.receive({ ...state, phase: 'waiting', ready: [false, false] })
  assert.equal(first.sent.at(-1).type, 'ready')
  first.onclose({ code: 1006 })
  assert.equal(net.snapshot, null)
  await new Promise((resolve) => setTimeout(resolve, 400))
  const second = Socket.last
  assert.notEqual(second, first)
  second.welcome()
  assert.equal(second.sent[0].token, first.sent[0].token)
  assert.equal(second.sent.at(-1).type, 'ready')
  first.receive(state)
  assert.equal(net.snapshot, null)
  second.onclose({ code: 4001 })
  assert.match(net.status, /another tab/)
  assert.equal(net.seat, null)
})
