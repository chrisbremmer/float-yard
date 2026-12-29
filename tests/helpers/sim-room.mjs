// The native room on a virtual clock: 30 coalesced sends a second, a relay that
// forwards only the latest value about 14.5 times a second, then latency,
// jitter and loss for each receiver. Deterministic for a given seed.
//
// With `hold`, the relay passes updates straight through, except that this
// share of them arrives holdMin to holdMax ms late, and the newest of those
// stuck behind it follows shortly after. That is the live room's shape.
export function seeded(seed = 1) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Fitted to the live probe in docs/platform.md: 22.9 updates a second, gaps
// 41 / 117 / 140 ms (median, p95, max), round trip 107 / 188 / 76 (min).
export const liveLink = { delay: 40, jitter: 4, irregular: 0.15, send: 24.5, hold: 0.08, holdMin: 75, holdMax: 95 }

export class SimNet {
  now = 1000
  queue = []
  order = 0
  members = new Map() // room name -> Map(peer -> SimRoom)
  cut = new Set() // peers whose connection is down
  refuse = false // joining a named room fails
  constructor({ delay = 0, jitter = 0, loss = 0, rate = 14.5, irregular = 0, reorder = false, send = 30, hold = 0, holdMin = 0, holdMax = 0, seed = 1 } = {}) {
    Object.assign(this, { delay, jitter, loss, rate, irregular, reorder, send, hold, holdMin, holdMax })
    this.random = seeded(seed)
  }
  at(time, run) {
    const item = { time, order: ++this.order, run }
    let i = this.queue.length
    while (i && this.queue[i - 1].time > time) i--
    this.queue.splice(i, 0, item)
  }
  advance(time) {
    while (this.queue.length && this.queue[0].time <= time) {
      const item = this.queue.shift()
      this.now = Math.max(this.now, item.time)
      item.run()
    }
    this.now = time
  }
  // A page with this label opens the artifact.
  open(peer, person = peer) {
    return new SimRoom(this, 'lobby', peer, person)
  }
}

class SimRoom {
  entries = new Map()
  mine = {}
  rev = 0
  sending = false
  relaying = false
  lastSend = -Infinity
  lastRelay = -Infinity
  watchers = new Set()
  errors = new Set()
  listeners = new Map()
  closed = false
  code = 'invalid_argument'
  constructor(net, name, peer, person) {
    Object.assign(this, { net, name, peer, person })
    if (!net.members.has(name)) net.members.set(name, new Map())
    const members = net.members.get(name)
    this.store(this, {}, 0)
    for (const other of members.values()) {
      net.at(net.now + net.delay + 5, () => {
        if (!this.closed && !other.closed && !this.entries.has(other.peer)) this.store(other, other.shared ?? {}, other.sharedRev ?? 0)
        if (!this.closed && !other.closed && !other.entries.has(peer)) other.store(this, this.shared ?? {}, this.sharedRev ?? 0)
      })
    }
    members.set(peer, this)
  }
  connected() {
    return !this.closed && !this.net.cut.has(this.peer)
  }
  onConnection() {
    return () => {}
  }
  onPeers(fn, onError = () => {}) {
    this.watchers.add(fn)
    this.errors.add(onError)
    return () => {
      this.watchers.delete(fn)
      this.errors.delete(onError)
    }
  }
  // The platform ends the room under a page that never left it.
  collapse(tell = true) {
    this.vanish()
    this.code = 'upstream_error'
    if (tell) for (const fn of [...this.errors]) fn({ code: this.code, message: 'gone' })
  }
  peers() {
    return this.view ?? (this.view = [...this.entries.values()].map((e) => e.peer))
  }
  store(from, presence, rev) {
    const me = from.peer === this.peer
    const peer = { peer: from.peer, by: null, isMe: from.person === this.person, sameTab: me, kind: 'viewer', guest: false }
    this.entries.set(from.peer, { rev, peer: Object.freeze({ ...peer, presence, updatedAt: this.net.now }) })
    this.view = null
    if (!me) for (const fn of this.watchers) fn({})
  }
  async presence(patch) {
    if (this.closed) throw Object.assign(Error('left'), { code: this.code })
    const next = { ...this.mine, ...patch }
    for (const k of Object.keys(next)) if (next[k] === null) delete next[k]
    const text = JSON.stringify(next)
    if (new TextEncoder().encode(text).length > 4096) throw Object.assign(Error('too big'), { code: 'invalid_argument' })
    this.mine = JSON.parse(text)
    this.rev++
    if (this.sending) return
    this.sending = true
    const { net } = this
    const slot = (1000 / net.send) * (net.hold ? 1 + (net.random() * 2 - 1) * net.irregular : 1)
    net.at(Math.max(net.now, this.lastSend + slot), () => {
      this.sending = false
      this.lastSend = net.now
      if (!this.closed) this.reachRelay()
    })
  }
  reachRelay() {
    const { net } = this
    if (net.cut.has(this.peer)) return
    if (this.relaying && net.hold) return void (this.behind = true)
    this.held = { presence: this.mine, rev: this.rev }
    if (this.relaying) return
    this.relaying = true
    const wait = net.hold
      ? net.now + (net.random() < net.hold ? net.holdMin + net.random() * (net.holdMax - net.holdMin) : 0)
      : this.lastRelay + (1000 / net.rate) * (1 + (net.random() * 2 - 1) * net.irregular)
    net.at(Math.max(net.now, wait), () => {
      this.relaying = false
      this.lastRelay = net.now
      const { presence, rev } = this.held
      this.shared = presence
      this.sharedRev = rev
      for (const other of net.members.get(this.name).values()) {
        if (other === this || net.random() * 100 < net.loss) continue
        net.at(net.now + net.delay + (net.random() * 2 - 1) * net.jitter, () => {
          if (this.closed || other.closed || net.cut.has(other.peer)) return
          if (net.reorder || rev > (other.entries.get(this.peer)?.rev ?? -1)) other.store(this, presence, rev)
        })
      }
      if (!this.behind) return
      this.behind = false
      net.at(net.now + net.random() * 1000 / net.send, () => this.reachRelay())
    })
  }
  // Editors only on the live platform. Play must never depend on it.
  async emit() {
    throw Object.assign(Error('no'), { code: 'not_permitted' })
  }
  on(topic, fn) {
    if (!this.listeners.has(topic)) this.listeners.set(topic, new Set())
    this.listeners.get(topic).add(fn)
    return () => this.listeners.get(topic).delete(fn)
  }
  async join(name) {
    if (this.net.refuse) throw Object.assign(Error('no'), { code: 'upstream_error' })
    const open = this.net.members.get(name)?.get(this.peer)
    return open ?? new SimRoom(this.net, name, this.peer, this.person)
  }
  async leave() {
    this.vanish()
  }
  // The page is gone: closed, crashed or reloaded, with no goodbye.
  vanish() {
    if (this.closed) return
    this.closed = true
    const members = this.net.members.get(this.name)
    members.delete(this.peer)
    for (const other of members.values())
      this.net.at(this.net.now + this.net.delay, () => {
        other.entries.delete(this.peer)
        other.view = null
      })
  }
}

// A browser window: its own frame clock, fixed steps and scripted hands.
export class Page {
  debt = 0
  events = []
  shots = 0
  frames = 0
  asleep = false
  play = () => ({})
  constructor(net, session, { fps = 60, phase = 0 } = {}) {
    Object.assign(this, { net, session, period: 1000 / fps, next: net.now + phase, last: net.now })
    session.onEvent = (e) => this.events.push({ ...e, seen: net.now, epoch: session.epoch })
  }
  frame() {
    const { session, net } = this
    this.debt += Math.min(100, net.now - this.last)
    this.last = net.now
    while (this.debt >= 1000 / 120) {
      this.debt -= 1000 / 120
      const hands = this.play(session, net.now) ?? {}
      const shot = session.tick(hands.keys ?? new Set(), !!hands.trigger, !!hands.press, !!hands.reload)
      if (shot) this.shots++
      this.onTick?.(shot)
    }
    session.update(net.now)
    this.frames++
    this.onFrame?.()
  }
}

export async function run(net, pages, ms, until = () => false) {
  const end = net.now + ms
  while (net.now < end) {
    const page = pages.filter((p) => !p.asleep).reduce((a, b) => (b.next < a.next ? b : a))
    const time = Math.min(end, page.next)
    net.advance(Math.max(net.now, time))
    if (page.next <= net.now) {
      page.frame()
      page.next += page.period
    }
    await null
    if (until()) return true
  }
  return until()
}
