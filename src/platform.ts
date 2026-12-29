// The only file that touches `claude`. Mirrors the native room API, which is
// documented and measured in docs/platform.md.
export type Sender = {
  peer: string // one open page. New on reload, the same in named rooms
  by: string | null
  isMe: boolean // any page of this viewer
  sameTab: boolean // this very page
  kind: 'viewer' | 'agent'
  guest: boolean
}
export type Presence = Readonly<Record<string, unknown>>
export type Peer = Sender & { presence: Presence; updatedAt: number }
export type Message = Sender & { topic: string; data?: unknown }
export type PeersChange = {
  peers: readonly Peer[]
  joined: readonly Peer[]
  left: readonly Peer[]
  updated: readonly Peer[]
}
export type RoomError = { code: string; message: string }
type OnError = (error: RoomError) => void
type Stop = () => void

interface Calls {
  peers(): readonly Peer[] // includes this page, marked sameTab
  presence(patch: Record<string, unknown>): Promise<void>
  emit(topic: string, data?: unknown): Promise<void>
  on(topic: string, fn: (message: Message) => void, onError?: OnError): Stop
  onPeers(fn: (change: PeersChange) => void, onError?: OnError): Stop
  connected(): boolean
  onConnection(fn: (connected: boolean) => void, onError?: OnError): Stop
}
export interface NamedRoom extends Calls {
  readonly name: string
  leave(): Promise<void>
}
export interface Room extends Calls {
  join(name: string): Promise<NamedRoom>
}
export type Conditions = { delay: number; jitter: number; loss: number; rate: number }

const runtime = () =>
  (globalThis as { claude?: { use?(name: 'room'): Promise<Room | null> } }).claude
const inDevelopment = () =>
  typeof window !== 'undefined' &&
  window.top === window &&
  (location.protocol === 'file:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname))
export const local = !runtime()?.use && inDevelopment()

export async function openRoom(): Promise<Room> {
  const claude = runtime()
  if (claude?.use) {
    const room = await claude.use('room').catch(() => null)
    if (room) return room
    throw Error('Live play is unavailable here. Sign in to Claude and open the shared link again.')
  }
  if (local) return new LocalRoom('float-yard', conditions(location.search))
  throw Error('Open the shared Claude Artifact to play online.')
}

// ?delay= and ?jitter= are one-way milliseconds, ?loss= is a percentage and
// ?rate= is updates delivered per second. ?delay=35&jitter=15 is close to live.
export function conditions(search: string): Conditions {
  const query = new URLSearchParams(search)
  const read = (key: string, fallback: number, max: number) => {
    const value = Number(query.get(key) ?? fallback)
    return Number.isFinite(value) ? Math.max(0, Math.min(max, value)) : fallback
  }
  return {
    delay: read('delay', 0, 5000),
    jitter: read('jitter', 0, 5000),
    loss: read('loss', 0, 100),
    rate: Math.max(1, read('rate', 22, 240)),
  }
}

const sendEvery = 1000 / 30
const silence = 4000
const maxBytes = 4096
const invalid = (message: string) => Object.assign(Error(message), { code: 'invalid_argument' })
function copy<T>(value: T): T {
  const text = JSON.stringify(value)
  if (text === undefined) return value
  if (new TextEncoder().encode(text).length > maxBytes) throw invalid('Over 4 KiB of JSON')
  return JSON.parse(text)
}

type Wire = { from: string; type: 'hello' | 'bye' | 'presence' | 'emit' } & {
  rev?: number
  presence?: Presence
  topic?: string
  data?: unknown
}
type Entry = { peer: Peer; rev: number; seen: number }

// Offline development only. A BroadcastChannel stand-in with the limits that
// shape the game: whole-object updates coalesced at the sender, then again at
// the relay, with optional delay, jitter and loss. It never counts as online.
export class LocalRoom implements Room, NamedRoom {
  readonly name: string
  private readonly id: string
  private readonly bus: BroadcastChannel
  private readonly link: Conditions
  private entries = new Map<string, Entry>()
  private snapshot: readonly Peer[] = Object.freeze([])
  private mine: Record<string, unknown> = {}
  private rev = 0
  private lastSend = -Infinity
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private sending = false
  private relay = new Map<string, Wire>()
  private readonly pulse: ReturnType<typeof setInterval>
  private readonly alive: ReturnType<typeof setInterval>
  private topics = new Map<string, Set<(message: Message) => void>>()
  private watchers = new Set<{ fn: (change: PeersChange) => void; first: boolean }>()
  private joined = new Set<string>()
  private updated = new Set<string>()
  private left = new Map<string, Peer>()
  private scheduled = false
  private rooms = new Map<string, LocalRoom>()
  private closed = false
  private readonly bye = () => this.bus.postMessage({ from: this.id, type: 'bye' })

  constructor(name: string, link: Conditions, id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)) {
    this.name = name
    this.link = link
    this.id = id
    this.bus = new BroadcastChannel(name)
    this.bus.onmessage = ({ data }) => this.arrive(data)
    this.store(id, {}, 0)
    this.bus.postMessage({ from: id, type: 'hello' })
    this.send()
    this.pulse = setInterval(() => this.forward(), 1000 / link.rate)
    this.alive = setInterval(() => {
      this.send()
      for (const [id, entry] of this.entries)
        if (id !== this.id && performance.now() - entry.seen > silence) this.drop(id)
    }, 1000)
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.bye)
  }

  connected() {
    return !this.closed
  }
  onConnection(fn: (connected: boolean) => void) {
    let on = true
    queueMicrotask(() => on && fn(this.connected()))
    return () => void (on = false)
  }
  peers() {
    return this.snapshot
  }
  onPeers(fn: (change: PeersChange) => void) {
    const watcher = { fn, first: true }
    this.watchers.add(watcher)
    this.schedule()
    return () => void this.watchers.delete(watcher)
  }

  async presence(patch: Record<string, unknown>) {
    this.check()
    const next = { ...this.mine, ...patch }
    for (const key of Object.keys(next)) if (next[key] === null) delete next[key]
    this.mine = copy(next)
    this.store(this.id, this.mine, ++this.rev)
    if (this.sending) return
    this.sending = true
    this.after(Math.max(0, sendEvery - (performance.now() - this.lastSend)), () => {
      this.sending = false
      this.send()
    })
  }
  async emit(topic: string, data?: unknown) {
    this.check()
    const message: Wire = { from: this.id, type: 'emit', topic, data: copy(data) }
    this.bus.postMessage(message)
    this.travel(message)
  }
  on(topic: string, fn: (message: Message) => void) {
    const listeners = this.topics.get(topic) ?? new Set()
    this.topics.set(topic, listeners)
    listeners.add(fn)
    return () => void listeners.delete(fn)
  }

  async join(name: string): Promise<NamedRoom> {
    this.check()
    if (!/^[a-z0-9][a-z0-9_.-]{0,47}$/.test(name)) throw invalid('Bad room name')
    const open = this.rooms.get(name)
    if (open && !open.closed) return open
    const room = new LocalRoom(this.name + '/' + name, this.link, this.id)
    this.rooms.set(name, room)
    return room
  }
  async leave() {
    if (this.closed) return
    this.closed = true
    for (const room of this.rooms.values()) await room.leave()
    this.bye()
    clearInterval(this.pulse)
    clearInterval(this.alive)
    for (const timer of this.timers) clearTimeout(timer)
    this.watchers.clear()
    this.topics.clear()
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.bye)
    this.bus.close()
  }

  private check() {
    if (this.closed) throw invalid('You left this room')
  }
  private after(ms: number, run: () => void) {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      run()
    }, ms)
    this.timers.add(timer)
  }
  private send() {
    this.lastSend = performance.now()
    this.bus.postMessage({ from: this.id, type: 'presence', presence: this.mine, rev: this.rev })
  }
  private arrive(message: Wire) {
    if (message.type === 'bye') {
      this.relay.delete(message.from)
      this.drop(message.from)
    } else if (message.type === 'hello') this.send()
    else if (message.type === 'emit') this.travel(message)
    else this.relay.set(message.from, message) // the relay keeps only the latest
  }
  private forward() {
    for (const message of this.relay.values()) this.travel(message)
    this.relay.clear()
  }
  private travel(message: Wire) {
    if (Math.random() * 100 < this.link.loss) return
    const wait = this.link.delay + (Math.random() * 2 - 1) * this.link.jitter
    if (wait > 0) this.after(wait, () => this.deliver(message))
    else this.deliver(message)
  }
  private deliver(message: Wire) {
    if (this.closed) return
    if (message.type === 'emit') {
      const received = { ...this.sender(message.from), topic: message.topic!, data: message.data }
      for (const fn of [...(this.topics.get(received.topic) ?? [])]) fn(received)
      return
    }
    const known = this.entries.get(message.from)
    if (known) known.seen = performance.now()
    if (!known || message.rev! > known.rev) this.store(message.from, message.presence!, message.rev!)
  }
  private sender(peer: string): Sender {
    // Pretend every window is a different person, except this one.
    const me = peer === this.id
    return { peer, by: null, isMe: me, sameTab: me, kind: 'viewer', guest: false }
  }
  private store(id: string, presence: Presence, rev: number) {
    const fresh = !this.entries.has(id)
    const peer = Object.freeze({
      ...this.sender(id),
      presence: Object.freeze({ ...presence }),
      updatedAt: Date.now(),
    })
    this.entries.set(id, { peer, rev, seen: performance.now() })
    if (fresh) this.joined.add(id)
    else if (!this.joined.has(id)) this.updated.add(id)
    this.publish()
  }
  private drop(id: string) {
    const entry = this.entries.get(id)
    if (!entry) return
    this.entries.delete(id)
    this.updated.delete(id)
    if (!this.joined.delete(id)) this.left.set(id, entry.peer)
    this.publish()
  }
  private publish() {
    this.snapshot = Object.freeze([...this.entries.values()].map((e) => e.peer))
    this.schedule()
  }
  // At most one delivery per frame, carrying the net change.
  private schedule() {
    if (this.scheduled) return
    this.scheduled = true
    const run = () => {
      this.scheduled = false
      if (this.closed) return
      const pick = (ids: Set<string>) => [...ids].flatMap((id) => this.entries.get(id)?.peer ?? [])
      const change = {
        peers: this.snapshot,
        joined: pick(this.joined),
        left: [...this.left.values()],
        updated: pick(this.updated),
      }
      this.joined.clear()
      this.updated.clear()
      this.left.clear()
      const changed = change.joined.length + change.left.length + change.updated.length
      for (const watcher of [...this.watchers]) {
        if (watcher.first) {
          watcher.first = false
          watcher.fn({ peers: this.snapshot, joined: this.snapshot, left: [], updated: [] })
        } else if (changed) watcher.fn(change)
      }
    }
    // Hidden windows get no frames, but the real room keeps talking to them.
    if (typeof requestAnimationFrame === 'function' && !document.hidden) requestAnimationFrame(run)
    else setTimeout(run, 16)
  }
}
