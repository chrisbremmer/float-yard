import { Duel } from './duel.ts'
import { spawn, type Player } from './move.ts'
import { Playback } from './playback.ts'
import type { NamedRoom, Room } from './platform.ts'
import { mask, simulate } from './protocol.ts'
import type { DuelEvent, Input, Phase, Pose, Rival, Seat, Session, Snapshot } from './protocol.ts'
import { Rifle, type Cue, type Shot } from './rifle.ts'
import {
  fingerprint,
  gunState,
  packGuest,
  packHost,
  peek,
  readGuest,
  readHost,
  settle,
  version,
  windowSize,
  type GuestPacket,
  type HostPacket,
} from './wire.ts'

const perMs = 120 / 1000
const idleEvery = 400
const quiet = 1500 // silence that counts as an interruption
const gone = 20000 // and silence that ends it
const claimFor = 1000
const findFor = 6000
const patience = 60000 // for a host who was there a moment ago, or a lost room
const remember = 15 * 60000 // how long a dropped player can still come back
// Errors that mean the room itself is gone, not that one update was refused.
const fatal = ['not_permitted', 'limit_reached', 'upstream_error']

type Options = {
  token: string // private to this browser tab. Survives a reload, not a new tab
  now?: () => number
  random?: () => number
  later?: (run: () => void, ms: number) => void
}
export type HostOptions = Options & { gravity: number; code?: string; score?: [number, number] }
// `patient` is for coming back to a yard we know: the host may be reloading too.
export type JoinOptions = Options & { code: string; patient?: boolean }

const howToMatch = 'Whoever shared this page must share the latest version, then both refresh.'
const comeBack = 'Waiting for the host to come back…'
const clean = (code: string) => code.replace(/\D/g, '')
const yard = (code: string) => 'yard-' + code

// Yards other pages advertise in the lobby room. Untrusted, like all presence.
// `differs` marks one run by another build, which this page can't join.
export function openYards(room: Pick<Room, 'peers'>) {
  const list: { code: string; gravity: number; players: 1 | 2; mine: boolean; differs?: true }[] = []
  for (const peer of room.peers()) {
    if (peer.sameTab) continue
    const ad = peer.presence?.yard as Record<string, unknown> | undefined
    if (!ad || typeof ad !== 'object' || !Number.isInteger(ad.v)) continue
    if (typeof ad.code !== 'string' || !/^\d{6}$/.test(ad.code)) continue
    if (![400, 700, 800].includes(ad.gravity as number) || list.some((y) => y.code === ad.code)) continue
    list.push({
      code: ad.code,
      gravity: ad.gravity as number,
      players: ad.open === 0 ? 2 : 1,
      mine: !!peer.isMe,
      ...(ad.v !== version && { differs: true as const }),
    })
  }
  return list.slice(0, 20)
}

const poseOf = (p: Player, gun: Rifle, t: number): Pose => ({
  t,
  x: p.x,
  y: p.y,
  z: p.z,
  vx: p.vx,
  vy: p.vy,
  vz: p.vz,
  yaw: p.yaw,
  pitch: p.pitch,
  eye: p.eye,
  duck: p.duck,
  ground: p.ground,
  tuck: p.tuck,
  reload: gun.reloadFraction,
})

// Joining a room you are still in hands back the same one, so a session that is
// saying goodbye must not close it under the session that just replaced it.
const holders = new WeakMap<Room, Map<string, Seated>>()

// What both seats share: the room, timing, ping, playback and event delivery.
abstract class Seated implements Session {
  abstract readonly seat: Seat
  readonly player = spawn()
  readonly gun = new Rifle()
  readonly correction = { x: 0, y: 0, z: 0 }
  code: string
  link: Session['link'] = 'joining'
  message = ''
  rivalAway = false
  ping = 0
  rate = 0
  onCue: (cue: Cue) => void = () => {}
  onEvent: (event: DuelEvent) => void = () => {}
  // Numbers for the netgraph and the tests.
  readonly stats = { sent: 0, bytes: 0, maxBytes: 0, repairs: 0, snaps: 0, maxRepair: 0, stale: 0 }

  protected readonly now: () => number
  protected readonly random: () => number
  protected readonly later: (run: () => void, ms: number) => void
  protected readonly user: string
  protected visit: string
  protected readonly playback = new Playback()
  protected room: NamedRoom | null = null
  protected exitRoom = () => {}
  protected snap: Snapshot | null = null
  protected clock = 0
  protected frame = -1
  protected away = false
  protected ended = false
  protected sequence = 0
  protected epoch = -1
  protected rev = 0
  protected remote = { visit: '', peer: '', rev: -1, q: 0, heard: 0, echoed: -1 }
  private read = new Map<string, unknown>()
  private delayed: DuelEvent[] = []
  private lastSend = -Infinity
  private told = ''
  private pings: number[] = []
  private heardAt: number[] = []
  private shotAt = -Infinity
  private deadAt = -Infinity

  constructor(code: string, options: Options) {
    this.code = code
    this.now = options.now ?? (() => performance.now())
    this.random = options.random ?? Math.random
    this.later = options.later ?? ((run, ms) => void setTimeout(run, ms))
    this.user = fingerprint(options.token)
    this.visit = this.newVisit()
    this.clock = this.now()
  }
  protected newVisit() {
    return Math.floor(this.random() * 2 ** 48).toString(36) + Math.floor(this.random() * 2 ** 24).toString(36)
  }

  // ---- shared read model
  get gravity() {
    return this.snap?.gravity ?? 400
  }
  get phase(): Phase {
    return this.snap?.phase ?? 'waiting'
  }
  get remaining() {
    return this.phase === 'countdown' && this.snap ? Math.max(0, (this.snap.until - this.hostTick()) / 120) : 0
  }
  get score(): readonly [number, number] {
    return this.snap?.score ?? [0, 0]
  }
  get hp(): readonly [number, number] {
    return this.snap ? [this.snap.players[0].hp, this.snap.players[1].hp] : [100, 100]
  }
  get ready(): readonly [boolean, boolean] {
    return this.snap?.ready ?? [false, false]
  }
  // Milliseconds behind the newest possible pose the opponent is drawn.
  get delay() {
    return this.playback.delay
  }
  protected abstract hostTick(): number
  protected abstract hear(peer: string, data: unknown): void
  protected abstract packet(): object
  protected abstract think(): void
  abstract tick(k: ReadonlySet<string>, trigger: boolean, press: boolean, reload: boolean): Shot | undefined
  abstract setReady(): void

  private lobbyRoom: Room | null = null
  private rooms: Map<string, Seated> | null = null
  private stopPeers = () => {}
  private attachedAt = 0
  private lostAt = -1 // when the room ended under us, until it holds again
  private tries = 0
  protected enter(lobby: Room, name: string) {
    this.lobbyRoom = lobby
    this.rooms = holders.get(lobby) ?? new Map()
    holders.set(lobby, this.rooms)
    this.rooms.set(name, this)
    return lobby.join(name).then((room) => ({ room, exit: () => this.exit(name, room) }))
  }
  private exit(name: string, room: NamedRoom) {
    if (this.rooms?.get(name) !== this) return
    this.rooms.delete(name)
    void room.leave().catch(() => {})
  }

  protected attach(room: NamedRoom, exit: () => void) {
    this.exitRoom = exit
    this.room = room
    this.read.clear()
    this.attachedAt = this.clock
    if (this.lostAt >= 0) this.wake(this.clock)
    // Frames stop in a hidden tab and its timers slow to a crawl. News from the
    // other player still arrives, so answer that. A friend can then join while
    // the host is off sending them the link.
    this.stopPeers = room.onPeers(
      () => {
        if (this.away && !this.ended) this.update(this.now())
      },
      () => this.lose(room),
    )
  }

  // The platform can end a named room. The match lives on this page, so go back
  // in under the same name and carry on.
  protected get cut() {
    return !this.room && this.lostAt >= 0
  }
  private lose(room: NamedRoom) {
    if (this.ended || this.room !== room) return
    this.stopPeers()
    this.room = null
    if (this.lostAt < 0) this.lostAt = this.clock
    this.retry()
  }
  private retry() {
    this.later(() => {
      if (this.ended || this.room) return
      const name = yard(this.code)
      const holder = this.rooms?.get(name)
      if (holder && holder !== this) return this.end('Opened again on this page.')
      this.enter(this.lobbyRoom!, name).then(
        ({ room, exit }) => (this.ended ? exit() : this.attach(room, exit)),
        () => this.retry(),
      )
    }, Math.min(8000, 250 * 2 ** this.tries++))
  }

  update(now: number) {
    const dt = Math.max(0, now - this.clock)
    this.clock = now
    if (dt > 500) this.wake(now)
    if (this.cut && now - this.lostAt > patience) this.end('Lost the connection to this yard. Open it again to play.')
    if (this.ended || (!this.room && !this.cut)) {
      this.settleCamera(dt)
      return
    }
    if (this.room && this.lostAt >= 0 && now - this.attachedAt > 5000) {
      this.lostAt = -1
      this.tries = 0
    }
    for (const peer of this.room?.peers() ?? []) {
      if (this.ended) return
      // The room hands back the same object until something new arrives.
      const data = peer.presence?.d
      if (peer.sameTab || !data || this.read.get(peer.peer) === data) continue
      this.read.set(peer.peer, data)
      this.hear(peer.peer, data)
    }
    if (this.ended) return
    this.think()
    if (this.ended) return
    this.playback.advance(now)
    this.deliver()
    this.settleCamera(dt)
    // Hand over the newest state every frame and let the platform pace itself.
    // A timer of our own beats against its 30 Hz one and loses 40% of updates.
    const visit = this.remote.visit
    if (visit !== '' || visit !== this.told || now - this.lastSend >= idleEvery) this.publish()
    this.told = visit
  }

  // This page slept. The other side wasn't silent, we weren't listening.
  protected wake(now: number) {
    if (this.remote.visit) this.remote.heard = now
    if (this.cut) this.lostAt = now
  }

  private settleCamera(dt: number) {
    const c = this.correction,
      decay = Math.exp(-dt / 45)
    c.x *= decay
    c.y *= decay
    c.z *= decay
  }

  protected publish() {
    const { room } = this
    if (!room) return
    this.rev++
    this.lastSend = this.clock
    const packet = this.packet()
    const bytes = JSON.stringify(packet).length
    this.stats.sent++
    this.stats.bytes = bytes
    this.stats.maxBytes = Math.max(this.stats.maxBytes, bytes)
    // A rejected update is one more lost packet. The next one repeats it all.
    room.presence({ d: packet }).catch((e) => {
      if (fatal.includes(e?.code)) this.lose(room)
    })
  }

  protected head() {
    const r = this.remote
    return {
      v: version,
      s: this.visit,
      u: this.user,
      r: this.rev,
      q: Math.round(this.clock),
      e: r.visit ? ([r.q, Math.round(this.clock - r.heard)] as [number, number]) : null,
      h: this.away ? (1 as const) : (0 as const),
      b: this.ended ? (1 as const) : (0 as const),
    }
  }

  // Accept a packet's envelope once, newest revision only.
  protected fresh(p: GuestPacket | HostPacket, peer: string): boolean {
    const r = this.remote
    if (p.r <= r.rev) {
      if (p.r < r.rev) this.stats.stale++
      return false
    }
    r.rev = p.r
    r.peer = peer // new after a reconnect
    r.q = p.q
    r.heard = this.clock
    this.rivalAway = p.h === 1
    this.heardAt.push(this.clock)
    this.heardAt = this.heardAt.filter((t) => this.clock - t < 2000)
    this.rate = this.heardAt.length / 2
    if (p.e && p.e[0] > r.echoed) {
      r.echoed = p.e[0]
      const trip = this.clock - p.e[0]
      if (trip >= 0 && trip < 10000) {
        this.pings.push(trip)
        if (this.pings.length > 21) this.pings.shift()
        this.ping = Math.round([...this.pings].sort((a, b) => a - b)[this.pings.length >> 1])
        this.timed(Math.max(0, trip - Math.max(0, p.e[1])))
      }
    }
    return true
  }
  protected timed(_wire: number) {}
  protected follow(peer: string, visit: string) {
    this.remote = { visit, peer, rev: -1, q: 0, heard: this.clock, echoed: -1 }
    this.rivalAway = false
    this.heardAt = []
    this.pings = []
  }
  protected listed() {
    return !!this.room?.peers().some((p) => p.peer === this.remote.peer)
  }

  // ---- events: once each, rival ones when their pose is on screen
  protected queue(e: DuelEvent) {
    const cosmetic = e.type !== 'hit' && e.type !== 'kill' && e.type !== 'point'
    if (!cosmetic) this.fire(e)
    else if (e.seat !== this.seat) this.delayed.push(e)
  }
  private deliver() {
    if (!this.delayed.length) return
    const due = this.delayed.filter((e) => e.t <= this.playback.view)
    if (!due.length) return
    this.delayed = this.delayed.filter((e) => e.t > this.playback.view)
    for (const e of due.sort((a, b) => a.t - b.t || a.id - b.id)) this.fire(e)
  }
  private fire(e: DuelEvent) {
    if (e.type === 'shot' && e.seat !== this.seat) this.shotAt = this.clock
    if (e.type === 'kill' && e.seat === this.seat) this.deadAt = this.clock
    this.onEvent(e)
  }

  // A new life for both: fresh sequence numbers, poses and camera.
  protected renew(snap: Snapshot) {
    this.epoch = snap.epoch
    this.sequence = 0
    this.delayed = []
    this.playback.reset()
    this.shotAt = this.deadAt = -Infinity
    Object.assign(this.player, snap.players[this.seat].p)
    Object.assign(gunState(this.gun), gunState(snap.players[this.seat].gun))
    this.correction.x = this.correction.y = this.correction.z = 0
  }

  rival(): Rival | null {
    const pose = this.remote.visit && this.snap ? this.playback.sample() : null
    if (!pose) return null
    const dead = this.snap!.players[1 - this.seat].dead
    if (!dead) this.deadAt = -Infinity
    else if (this.deadAt === -Infinity) this.deadAt = this.clock
    return {
      ...pose,
      dead,
      shotAge: (this.clock - this.shotAt) / 1000,
      deadAge: dead ? (this.clock - this.deadAt) / 1000 : Infinity,
    }
  }

  setAway(away: boolean) {
    if (this.away === away || this.ended) return
    const now = this.now()
    if (now - this.clock > 500) this.wake(now)
    this.clock = now
    this.away = away
    // Frames stop while hidden, so this is the last chance to say so.
    if (this.room) {
      this.think()
      if (!this.ended) this.publish()
    }
  }

  protected end(message: string) {
    if (this.ended) return
    this.ended = true
    this.link = 'closed'
    this.message = message
    this.publish()
    // Give the goodbye a few send intervals to leave before the presence clears.
    this.later(this.exitRoom, 250)
  }
  leave() {
    this.end('')
  }
}

export class HostSession extends Seated {
  readonly seat = 0 as const
  private readonly lobby: Room
  private readonly gravitySetting: number
  private duel: Duel
  private generation = 1
  private claimed = false
  private joinedAt = -1
  private guest: { s: string; u: string } | null = null
  private retired = new Set<string>()
  // Whoever dropped out last, so a closed laptop doesn't cost them the match.
  private kept: { u: string; score: [number, number]; at: number } | null = null
  private poses: Pose[] = []
  private outgoing: DuelEvent[] = []
  private advert = ''
  private guestTime = -1
  private attempt = 0

  constructor(room: Room, options: HostOptions) {
    super('', options)
    this.lobby = room
    this.gravitySetting = options.gravity
    this.duel = new Duel(options.gravity, options.score)
    this.duel.connect(0)
    const wanted = clean(options.code ?? '')
    this.code = wanted.length === 6 ? wanted : this.draw()
    this.message = 'Opening a yard…'
    this.take()
    this.open()
  }

  private draw() {
    return String(100000 + Math.floor(this.random() * 900000))
  }

  private open() {
    const attempt = ++this.attempt,
      code = this.code
    this.joinedAt = -1
    this.enter(this.lobby, yard(code)).then(
      ({ room, exit }) => {
        if (this.ended || attempt !== this.attempt) return exit()
        this.attach(room, exit)
      },
      () => {
        if (this.ended || attempt !== this.attempt) return
        this.ended = true
        this.link = 'closed'
        this.message = 'Could not open a yard. Reload the page and try again.'
      },
    )
  }

  // Names aren't reserved. Whoever answers first in a room owns its code.
  private collide() {
    this.exitRoom()
    this.room = null
    this.code = this.draw()
    this.open()
  }

  protected hostTick() {
    return this.snap?.tick ?? 0
  }

  private take() {
    this.snap = this.duel.snapshot()
    if (this.snap.epoch !== this.epoch) {
      this.renew(this.snap)
      this.poses = []
      this.guestTime = -1
    }
  }

  private drain() {
    for (const e of this.duel.drain()) {
      this.queue(e)
      const theirs = e.seat === 1 && e.type !== 'hit' && e.type !== 'kill' && e.type !== 'point'
      if (this.guest && !theirs) this.outgoing.push(e)
    }
  }

  protected hear(peer: string, data: unknown) {
    const kind = peek(data)
    if (!kind) return
    if (kind.k === 'h') {
      const other = readHost(data)
      if (this.claimed || !other || other.b || other.u === this.user) return
      // Two pages claiming at once: the lower visit id keeps the code.
      if (!other.c || other.s < this.visit) this.collide()
      return
    }
    if (kind.v !== version) {
      if (!this.guest) this.message = 'Your friend has a different version. ' + howToMatch
      return
    }
    const p = readGuest(data)
    if (!p || !this.claimed || this.retired.has(p.s)) return
    if (p.s !== this.remote.visit) {
      if (p.b) return
      const same = this.guest?.u === p.u
      if (this.guest && !same) return
      // Same private token, new visit: a reload, or a duplicated tab taking over.
      if (this.guest) this.retired.add(this.guest.s)
      else {
        const { kept } = this
        if (kept?.u === p.u) {
          if (this.clock - kept.at < remember) this.start(kept.score)
          this.kept = null
        }
        this.duel.connect(1)
        this.outgoing = []
      }
      this.guest = { s: p.s, u: p.u }
      this.follow(peer, p.s)
      // A reloaded page lost its place in this life. Replay the point.
      if (same && this.playing()) this.duel.pause(true)
      this.take()
    }
    if (!this.fresh(p, peer)) return
    if (p.b) return this.vacate()
    if (p.m !== this.generation) return
    this.outgoing = this.outgoing.filter((e) => e.id > p.a)
    if (p.y && p.ep === this.epoch && (this.phase === 'waiting' || this.phase === 'over')) this.duel.setReady(1)
    if (p.i.length && p.ep === this.epoch) this.duel.receive(1, p.ep, p.i)
  }

  private playing() {
    return this.phase === 'countdown' || this.phase === 'live' || this.phase === 'down'
  }

  // The seat opens again. The next guest starts a new match.
  private vacate(dropped = false) {
    if (dropped) this.kept = { u: this.guest!.u, score: this.duel.snapshot().score, at: this.clock }
    if (this.guest) this.retired.add(this.guest.s)
    this.guest = null
    this.follow('', '')
    this.generation++
    this.outgoing = []
    this.start([0, 0])
    this.take()
  }
  private start(score: [number, number]) {
    this.duel = new Duel(this.gravitySetting, score)
    this.duel.connect(0)
    this.epoch = -1
  }

  protected think() {
    const now = this.clock
    if (!this.claimed) {
      if (!this.room) return
      if (this.joinedAt < 0) this.joinedAt = now
      if (now - this.joinedAt < claimFor) return
      this.claimed = true
      this.message = ''
    }
    if (this.guest) {
      const silence = now - this.remote.heard
      // A hidden page stops talking but keeps its place in the room.
      if (silence > gone && !this.cut && !(this.rivalAway && this.listed())) this.vacate(true)
    }
    const broken = !!this.guest && now - this.remote.heard > quiet
    const hold = !!this.guest && (broken || this.rivalAway || this.away)
    if (hold && this.playing()) this.duel.pause(true)
    else if (!hold && this.guest && this.phase === 'paused') this.duel.pause(false)
    this.take()
    this.drain()
    this.link = !this.guest ? 'waiting' : broken && !this.rivalAway ? 'stalled' : 'up'
    if (this.cut) this.message = 'Connection lost. Reconnecting…'
    else if (this.guest) {
      this.message = this.rivalAway
        ? 'Your friend is in another window. Paused.'
        : !broken
          ? ''
          : this.listed()
            ? 'Connection interrupted. Paused.'
            : 'Your friend left. Holding the seat…'
    } else if (this.kept && now - this.kept.at < remember)
      this.message = 'Your friend dropped out. If they come back soon, the score does too.'
    else if (!this.message.startsWith('Your friend has')) this.message = ''
    this.advertise()
    this.watch()
  }

  private advertise() {
    const yard = this.claimed
      ? { v: version, code: this.code, gravity: this.gravitySetting, open: this.guest ? 0 : 1 }
      : null
    const key = JSON.stringify(yard)
    if (key === this.advert) return
    this.advert = key
    this.lobby.presence({ yard }).catch(() => {
      this.advert = ''
    })
  }

  // Hand the guest's newly executed poses to playback.
  private watch() {
    if (!this.guest || !this.snap) return
    const poses = this.duel.poses(1, this.guestTime)
    // Before the first round nobody has moved. Show them at their spawn.
    if (!poses.length && this.guestTime < 0) poses.push(poseOf(this.snap.players[1].p, this.snap.players[1].gun, 0))
    if (!poses.length) return
    this.guestTime = poses.at(-1)!.t
    this.playback.push(poses, this.clock)
  }

  // Call at 120 Hz for as long as the session exists. It is the world's clock.
  tick(keys: ReadonlySet<string>, trigger: boolean, press: boolean, reload: boolean): Shot | undefined {
    if (this.ended || this.away) return
    let shot: Shot | undefined
    const { yaw, pitch } = this.player
    const before = this.epoch
    if ((this.phase === 'live' || this.phase === 'down') && !this.snap!.players[0].dead) {
      const input = settle({
        n: ++this.sequence,
        keys: mask(keys),
        yaw,
        pitch,
        trigger,
        press,
        reload,
        view: this.playback.view,
        at: this.snap!.tick + 1,
      })
      shot = simulate(this.player, this.gun, input, this.onCue)
      this.duel.receive(0, this.epoch, [input])
    }
    this.duel.step()
    this.take()
    this.drain()
    if (this.epoch === before) {
      const self = this.snap!.players[0]
      Object.assign(this.player, self.p, { yaw, pitch })
      Object.assign(gunState(this.gun), gunState(self.gun))
    }
    const t = this.snap!.tick
    this.poses.push(poseOf(this.snap!.players[0].p, this.gun, t))
    if (this.poses.length > 64) this.poses.shift()
    return shot
  }

  setReady() {
    if (this.guest) this.duel.setReady(0)
    this.take()
  }

  protected packet() {
    const newest = this.poses.at(-1)?.t ?? 0
    const poses = this.poses.filter((p) => p.t === newest || (p.t % 3 === 0 && newest - p.t <= 42))
    return packHost({
      ...this.head(),
      k: 'h',
      c: this.claimed ? 0 : 1,
      g: this.guest,
      m: this.generation,
      state: this.guest ? this.snap : null,
      poses,
      events: this.outgoing,
    })
  }

  protected end(message: string) {
    if (this.advert && this.advert !== 'null') this.lobby.presence({ yard: null }).catch(() => {})
    super.end(message)
  }
}

type Predicted = { input: Input; p: Player; gun: ReturnType<typeof gunState> }

export class GuestSession extends Seated {
  readonly seat = 1 as const
  private pending: Predicted[] = []
  private generation = 0
  private hostUser = ''
  private welcomed = false
  private played = false // seated here before, so worth waiting for
  private readonly patient: boolean
  private wantsReady = false
  private lastEvent = 0
  private joinedAt = -1
  private seenHost = -1
  private others = new Map<string, { rev: number; at: number }>()
  private clocks: { at: number; wire: number; offset: number }[] = []
  private offset: number | null = null // host tick at local time zero

  constructor(room: Room, options: JoinOptions) {
    super(clean(options.code), options)
    this.patient = !!options.patient
    this.message = this.patient ? comeBack : 'Joining…'
    if (this.code.length !== 6) {
      this.ended = true
      this.link = 'closed'
      this.message = 'No yard with that code.'
      return
    }
    this.enter(room, yard(this.code)).then(
      ({ room: named, exit }) => {
        if (this.ended) return exit()
        this.attach(named, exit)
      },
      () => {
        if (this.ended) return
        this.ended = true
        this.link = 'closed'
        this.message = 'Could not join. Reload the page and try again.'
      },
    )
  }

  // Best estimate of the host's tick right now, never behind what it told us.
  protected hostTick() {
    const known = this.snap?.tick ?? 0
    return this.offset === null ? known : Math.max(known, this.clock * perMs + this.offset)
  }
  // The countdown ends on our clock, so both players may move at the same time.
  get phase(): Phase {
    const phase = this.snap?.phase ?? 'waiting'
    return phase === 'countdown' && this.offset !== null && this.hostTick() >= this.snap!.until ? 'live' : phase
  }
  get unacknowledged() {
    return this.pending.length
  }

  protected hear(peer: string, data: unknown) {
    const kind = peek(data)
    if (kind?.k !== 'h') return
    if (kind.v !== version) {
      if (!this.welcomed) this.end('The host has a different version. ' + howToMatch)
      return
    }
    const p = readHost(data)
    if (!p || p.c) return
    const seen = this.others.get(p.s)
    if (!seen || p.r > seen.rev) this.others.set(p.s, { rev: p.r, at: this.clock })
    if (p.s !== this.remote.visit) {
      // Presence of a page that has gone can linger beside its replacement.
      const current = this.others.get(this.remote.visit)
      if (p.b || (current && this.clock - current.at < quiet)) return
      if (this.others.get(p.s)!.at !== this.clock) return
      if (this.hostUser && p.u !== this.hostUser) return
      this.hostUser = p.u
      this.seenHost = this.clock
      this.welcomed = false
      this.follow(peer, p.s)
      this.generation = -1
    }
    if (!this.fresh(p, peer)) return
    if (p.b) return this.end('The host closed the yard.')
    if (!p.g || p.g.s !== this.visit) {
      if (p.g && p.g.u !== this.user) {
        if (this.welcomed) return this.end('Your seat was taken.')
        // The last word before a seat opened can still be in the mailbox.
        // Only believe a yard is full if it goes on saying so.
        if (this.fullAt < 0) this.fullAt = this.clock
        if (this.clock - this.fullAt >= 1000) this.end('Yard is full.')
        return
      }
      this.fullAt = -1
      if (p.g && this.welcomed) return this.end('Opened in another tab.')
      // The host gave up on us after a long silence, and will seat us again
      // only as a new visit.
      if (!p.g && this.welcomed) {
        this.visit = this.newVisit()
        this.drift()
      }
      return
    }
    if (!p.state) return
    this.welcomed = this.played = true
    this.receive(p, p.state)
  }

  private fullAt = -1

  // Out of the match, but still knocking on the same yard.
  private drift() {
    this.welcomed = this.wantsReady = false
    this.seenHost = this.clock
    this.link = 'joining'
    this.message = comeBack
  }

  // Trip time without the wait for the other side's next send.
  protected timed(wire: number) {
    this.wire = wire
  }
  private wire = -1

  private receive(p: HostPacket, state: Snapshot) {
    if (p.m !== this.generation) {
      this.generation = p.m
      this.lastEvent = 0
      this.epoch = -1
      this.offset = null
      this.clocks = []
    }
    if (this.wire >= 0) {
      this.clocks = this.clocks.filter((c) => this.clock - c.at < 6000)
      this.clocks.push({
        at: this.clock,
        wire: this.wire,
        offset: state.tick + (this.wire / 2) * perMs - this.clock * perMs,
      })
      // The quickest trip had the least waiting in it, so it guesses best.
      this.offset = this.clocks.reduce((a, b) => (b.wire < a.wire ? b : a)).offset
      this.wire = -1
    }
    this.snap = state
    if (state.phase === 'countdown' || state.phase === 'live') this.wantsReady = false
    const self = state.players[1]
    if (state.epoch !== this.epoch) {
      this.pending = []
      this.renew(state)
      this.sequence = self.ack
    } else this.reconcile(self)
    this.playback.push(p.poses, this.clock)
    for (const e of p.events) {
      if (e.id <= this.lastEvent) continue
      this.lastEvent = e.id
      this.queue(e)
    }
  }

  // The host ran the same commands through the same code, so normally there is
  // nothing to do. A difference means a lost command or another browser's sine.
  private reconcile(self: Snapshot['players'][number]) {
    let judged: Predicted | undefined
    while (this.pending.length && this.pending[0].input.n <= self.ack) judged = this.pending.shift()
    if (self.dead) {
      this.pending = []
      const { yaw, pitch } = this.player
      Object.assign(this.player, self.p, { yaw, pitch })
      Object.assign(gunState(this.gun), gunState(self.gun))
      return
    }
    if (self.ack > this.sequence) this.sequence = self.ack
    else if (!judged || judged.input.n !== self.ack || agrees(judged, self)) return
    const { x, y, z, yaw, pitch } = this.player
    Object.assign(this.player, self.p)
    Object.assign(gunState(this.gun), gunState(self.gun))
    for (const step of this.pending) {
      simulate(this.player, this.gun, step.input)
      step.p = { ...this.player }
      step.gun = { ...gunState(this.gun) }
    }
    this.player.yaw = yaw
    this.player.pitch = pitch
    const c = this.correction
    c.x += x - this.player.x
    c.y += y - this.player.y
    c.z += z - this.player.z
    const size = Math.hypot(c.x, c.y, c.z)
    this.stats.repairs++
    this.stats.maxRepair = Math.max(this.stats.maxRepair, size)
    if (size > 0.55) {
      this.stats.snaps++
      c.x = c.y = c.z = 0
    }
  }

  protected think() {
    const now = this.clock
    if (this.cut) {
      this.joinedAt = now
      this.message = 'Connection lost. Reconnecting…'
      if (this.welcomed) this.link = 'stalled'
      return
    }
    if (this.joinedAt < 0) this.joinedAt = now
    if (!this.remote.visit) {
      if (this.patient) this.message = comeBack
      if (now - this.joinedAt > (this.patient ? patience : findFor))
        this.end(this.patient ? 'The host did not come back.' : 'No yard with that code.')
      return
    }
    if (!this.welcomed) {
      const waited = now - this.seenHost
      const silent = now - this.remote.heard > quiet
      // Still in the room but silent: their tab is asleep, not gone.
      if (silent && this.listed()) this.message = 'The host is in another window. Waiting for them…'
      else if (waited > (this.played ? remember : this.patient ? patience : gone))
        this.end(this.played ? 'The host left.' : 'The host is not responding.')
      else if (silent && (this.played || this.patient)) this.message = comeBack
      else if (this.snap) this.message = 'The host is back. Rejoining…'
      return
    }
    const silence = now - this.remote.heard
    if (silence > gone && !(this.rivalAway && this.listed())) return this.drift()
    const broken = silence > quiet && !this.rivalAway
    this.link = broken ? 'stalled' : 'up'
    this.message = this.rivalAway
      ? 'The host is in another window. Paused.'
      : !broken
        ? ''
        : this.listed()
          ? 'Connection interrupted…'
          : 'The host left. Waiting for them to return…'
  }

  tick(keys: ReadonlySet<string>, trigger: boolean, press: boolean, reload: boolean): Shot | undefined {
    const phase = this.phase
    if (this.ended || this.away || !this.snap || !this.welcomed) return
    if ((phase !== 'live' && phase !== 'down') || this.snap.players[1].dead) return
    // The host may not have heard any of this window. Wait rather than drift.
    if (this.pending.length >= windowSize) return
    const { yaw, pitch } = this.player
    const input = settle({
      n: ++this.sequence,
      keys: mask(keys),
      yaw,
      pitch,
      trigger,
      press,
      reload,
      view: this.playback.view,
      at: this.hostTick(),
    })
    const shot = simulate(this.player, this.gun, input, this.onCue)
    this.pending.push({ input, p: { ...this.player }, gun: { ...gunState(this.gun) } })
    this.player.yaw = yaw
    this.player.pitch = pitch
    return shot
  }

  setReady() {
    const phase = this.snap?.phase
    if (!phase || phase === 'waiting' || phase === 'over') this.wantsReady = true
  }
  get ready(): readonly [boolean, boolean] {
    return [this.snap?.ready[0] ?? false, this.wantsReady || (this.snap?.ready[1] ?? false)]
  }

  protected packet() {
    const phase = this.snap?.phase
    return packGuest({
      ...this.head(),
      k: 'g',
      m: Math.max(0, this.generation),
      ep: Math.max(0, this.epoch),
      y: this.wantsReady && (phase === 'waiting' || phase === 'over') ? 1 : 0,
      a: this.lastEvent,
      i: this.pending.map((step) => step.input),
    })
  }
}

const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance
function agrees(mine: Predicted, theirs: Snapshot['players'][number]) {
  const a = mine.p,
    b = theirs.p,
    g = mine.gun,
    h = gunState(theirs.gun)
  return (
    near(a.x, b.x, 0.002) &&
    near(a.y, b.y, 0.002) &&
    near(a.z, b.z, 0.002) &&
    near(a.vx, b.vx, 0.01) &&
    near(a.vy, b.vy, 0.01) &&
    near(a.vz, b.vz, 0.01) &&
    near(a.eye, b.eye, 0.002) &&
    a.ground === b.ground &&
    a.duck === b.duck &&
    g.ammo === h.ammo &&
    g.fired === h.fired &&
    g.cooldown === h.cooldown &&
    g.reloadAge === h.reloadAge &&
    near(g.heat, h.heat, 0.001) &&
    near(g.pitch, h.pitch, 0.0005) &&
    near(g.yaw, h.yaw, 0.0005)
  )
}

export function hostDuel(room: Room, options: HostOptions): HostSession {
  return new HostSession(room, options)
}
export function joinDuel(room: Room, options: JoinOptions): GuestSession {
  return new GuestSession(room, options)
}
