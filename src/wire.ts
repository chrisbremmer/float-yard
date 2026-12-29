import { quantizePitch, quantizeYaw, pitchSteps, yawSteps } from './protocol.ts'
import type { DuelEvent, Fighter, Input, Phase, Pose, Seat, Snapshot } from './protocol.ts'
import { spawn } from './move.ts'
import { Rifle } from './rifle.ts'

// Everything that crosses the room, and every check on what comes back.
// Presence drops, repeats and coalesces, so each packet is complete by itself.
// Readers return null for anything malformed. They never throw.
export const version = 1
export const windowSize = 120
export const packetLimit = 3500

type Common = {
  v: number
  s: string // this visit. New after every reload
  u: string // private seat token, hashed
  r: number // revision, increasing
  q: number // sender's clock in ms
  e: [q: number, held: number] | null // newest clock seen from the other side
  h: 0 | 1 // page hidden
  b: 0 | 1 // leaving on purpose
}
export type GuestPacket = Common & {
  k: 'g'
  m: number // match generation these fields refer to
  ep: number
  y: 0 | 1 // ready for the phase following `ep`
  a: number // newest event id seen
  i: Input[]
}
export type HostPacket = Common & {
  k: 'h'
  c: 0 | 1 // still claiming the code
  g: { s: string; u: string } | null // who holds the guest seat
  m: number
  state: Snapshot | null
  poses: Pose[]
  events: DuelEvent[]
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const whole = (x: unknown, max = 1e9): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= max
const id = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 32
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const round = (x: number, digits: number) => {
  const k = 10 ** digits
  return Math.round(x * k) / k + 0
}

// Accidents only. Anyone in the room can read or copy this value, so it keeps
// a friend's reload in the right seat. It does not keep a cheat out of it.
export function fingerprint(token: string) {
  let a = 0x811c9dc5,
    b = 0x1505
  for (let i = 0; i < token.length; i++) {
    a = Math.imul(a ^ token.charCodeAt(i), 0x01000193)
    b = Math.imul(b, 33) ^ token.charCodeAt(i)
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}

// ---- commands: 11 bytes each, base64 ------------------------------------
// flags u16, yaw u24, pitch i16, view u16 (quarter ticks), at u16
const stride = 11
const yawUnit = (Math.PI * 2) / yawSteps
const pitchUnit = 1.6 / pitchSteps
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

// The exact values the other end will decode. Predict with these.
export function settle(input: Input): Input {
  return {
    ...input,
    yaw: quantizeYaw(input.yaw),
    pitch: quantizePitch(input.pitch),
    view: Math.max(0, Math.round(input.view * 4) / 4),
    at: Math.max(0, Math.round(input.at)),
  }
}

export function packInputs(inputs: readonly Input[]): [number, number, number, string] | 0 {
  if (!inputs.length) return 0
  const list = inputs.slice(0, windowSize)
  const view = Math.floor(Math.min(...list.map((i) => i.view)))
  const at = Math.min(...list.map((i) => i.at))
  let raw = ''
  const u16 = (x: number) => String.fromCharCode((x >> 8) & 255, x & 255)
  for (const i of list) {
    const yaw = Math.round(i.yaw / yawUnit) % yawSteps
    raw += u16(i.keys | (i.trigger ? 128 : 0) | (i.press ? 256 : 0) | (i.reload ? 512 : 0))
    raw += String.fromCharCode((yaw >> 16) & 255) + u16(yaw)
    raw += u16(Math.round(i.pitch / pitchUnit) & 0xffff)
    raw += u16(clamp(Math.round((i.view - view) * 4), 0, 65535))
    raw += u16(clamp(i.at - at, 0, 65535))
  }
  return [list[0].n, view, at, btoa(raw)]
}

export function unpackInputs(x: unknown): Input[] | null {
  if (x === 0) return []
  if (!Array.isArray(x) || x.length !== 4) return null
  const [n, view, at, code] = x
  if (!whole(n) || n < 1 || !whole(view) || !whole(at) || typeof code !== 'string') return null
  if (!code || code.length > Math.ceil((stride * windowSize) / 3) * 4) return null
  let raw
  try {
    raw = atob(code)
  } catch {
    return null
  }
  if (raw.length % stride) return null
  const u16 = (k: number) => (raw.charCodeAt(k) << 8) | raw.charCodeAt(k + 1)
  const list: Input[] = []
  for (let k = 0; k < raw.length; k += stride) {
    const flags = u16(k)
    const pitch = ((u16(k + 5) << 16) >> 16) * pitchUnit
    if (Math.abs(pitch) > 1.531) return null
    list.push({
      n: n + k / stride,
      keys: flags & 127,
      trigger: !!(flags & 128),
      press: !!(flags & 256),
      reload: !!(flags & 512),
      yaw: ((raw.charCodeAt(k + 2) << 16) | u16(k + 3)) * yawUnit,
      pitch,
      view: view + u16(k + 7) / 4,
      at: at + u16(k + 9),
    })
  }
  return list
}

// ---- poses and fighters --------------------------------------------------
type PoseRow = number[]
function packPose(p: Pose, tick: number): PoseRow {
  return [
    tick - p.t,
    round(p.x, 3),
    round(p.y, 3),
    round(p.z, 3),
    round(p.vx, 2),
    round(p.vy, 2),
    round(p.vz, 2),
    round(quantizeYaw(p.yaw), 4),
    round(p.pitch, 4),
    round(p.eye, 3),
    round(p.tuck, 3),
    +p.duck + 2 * +p.ground,
    round(p.reload, 3),
  ]
}
const place = (x: number, y: number, z: number) => Math.abs(x) < 100 && Math.abs(y) < 200 && Math.abs(z) < 100
function readPose(r: unknown, tick: number): Pose | null {
  if (!Array.isArray(r) || r.length !== 13 || !r.every(num)) return null
  const [back, x, y, z, vx, vy, vz, yaw, pitch, eye, tuck, flags, reload] = r as number[]
  if (!whole(back, 1000) || back > tick || !place(x, y, z)) return null
  return {
    t: tick - back,
    x,
    y,
    z,
    vx: clamp(vx, -100, 100),
    vy: clamp(vy, -100, 100),
    vz: clamp(vz, -100, 100),
    yaw,
    pitch: clamp(pitch, -1.6, 1.6),
    eye: clamp(eye, 0, 2),
    tuck: clamp(tuck, 0, 1),
    duck: !!(flags & 1),
    ground: !!(flags & 2),
    reload: clamp(reload, -1, 1),
  }
}

type GunState = Pick<Rifle, 'ammo' | 'fired' | 'cooldown' | 'age' | 'reloadAge' | 'heat' | 'pitch' | 'yaw'> & {
  up: number
  side: number
  dry: boolean
  queued: number
}
export const gunState = (gun: Rifle) => gun as unknown as GunState

function packFighter(f: Fighter): number[] {
  const p = f.p,
    g = gunState(f.gun)
  return [
    f.ack,
    f.hp,
    +f.dead,
    ...[p.x, p.y, p.z, p.vx, p.vy, p.vz, p.eye, p.yaw, p.pitch, p.tuck, p.recovery].map((n) => round(n, 6)),
    +p.ground + 2 * +p.duck + 4 * +p.jumpHeld + 8 * +p.autoHop + 16 * +g.dry,
    p.jumpBuffer,
    g.ammo,
    g.fired,
    g.cooldown,
    Math.min(g.age, 1e6),
    g.reloadAge,
    g.queued,
    ...[g.heat, g.pitch, g.yaw, g.up, g.side].map((n) => round(n, 7)),
  ]
}
function readFighter(r: unknown, gravity: number): Fighter | null {
  if (!Array.isArray(r) || r.length !== 27 || !r.every(num)) return null
  const n = r as number[]
  if (!whole(n[0]) || !place(n[3], n[4], n[5])) return null
  const flags = n[14]
  const gun = new Rifle()
  Object.assign(gunState(gun), {
    ammo: clamp(n[16], 0, 99),
    fired: Math.max(0, n[17]),
    cooldown: clamp(n[18], 0, 1000),
    age: Math.max(0, n[19]),
    reloadAge: clamp(n[20], -1, 1000),
    queued: clamp(n[21], 0, 1000),
    heat: clamp(n[22], 0, 100),
    pitch: clamp(n[23], -3, 3),
    yaw: clamp(n[24], -3, 3),
    up: clamp(n[25], -3, 3),
    side: clamp(n[26], -3, 3),
    dry: !!(flags & 16),
  })
  const p = Object.assign(spawn(), {
    x: n[3],
    y: n[4],
    z: n[5],
    vx: clamp(n[6], -100, 100),
    vy: clamp(n[7], -100, 100),
    vz: clamp(n[8], -100, 100),
    eye: clamp(n[9], 0, 2),
    yaw: n[10],
    pitch: clamp(n[11], -1.6, 1.6),
    tuck: clamp(n[12], 0, 1),
    recovery: clamp(n[13], 0, 1),
    ground: !!(flags & 1),
    duck: !!(flags & 2),
    jumpHeld: !!(flags & 4),
    autoHop: !!(flags & 8),
    jumpBuffer: clamp(n[15], 0, 10),
    gravity,
  })
  return { p, gun, ack: n[0], hp: clamp(n[1], 0, 100), dead: !!n[2] }
}

// ---- events --------------------------------------------------------------
const kinds: DuelEvent['type'][] = ['shot', 'hit', 'kill', 'point', 'jump', 'land', 'step', 'reload']
function packEvent(e: DuelEvent): number[] {
  const row = [e.id, kinds.indexOf(e.type), e.seat, round(e.t, 2), +!!e.head + 2 * +!!e.draw, e.damage ?? 0]
  if (e.x !== undefined && e.y !== undefined && e.z !== undefined)
    row.push(round(e.x, 2), round(e.y, 2), round(e.z, 2))
  return row
}
function readEvent(r: unknown): DuelEvent | null {
  if (!Array.isArray(r) || (r.length !== 6 && r.length !== 9) || !r.every(num)) return null
  const [eid, kind, seat, t, flags, damage, x, y, z] = r as number[]
  if (!whole(eid) || !kinds[kind] || (seat !== 0 && seat !== 1) || t < 0) return null
  const e: DuelEvent = { id: eid, type: kinds[kind], seat: seat as Seat, t }
  if (flags & 1) e.head = true
  if (flags & 2) e.draw = true
  if (damage) e.damage = damage
  return r.length === 9 ? { ...e, x, y, z } : e
}
// Least useful first. The snapshot already carries health, ammo and score.
const expendable: DuelEvent['type'][] = ['step', 'land', 'jump', 'reload', 'shot', 'hit']

// ---- packets -------------------------------------------------------------
const phases: Phase[] = ['waiting', 'countdown', 'live', 'down', 'over', 'paused']

export function packGuest(p: GuestPacket): object {
  return { ...p, i: packInputs(p.i) }
}

// Trims `events` in place, oldest and least important first, so a dropped
// footstep stays dropped. Kills and points are never removed.
export function packHost(p: HostPacket): object {
  const { state, poses, events, ...head } = p
  const build = (rows: Pose[]) => ({
    ...head,
    st: state && [
      state.tick,
      state.epoch,
      phases.indexOf(state.phase),
      state.until,
      state.gravity,
      ...state.score,
      +state.ready[0] + 2 * +state.ready[1],
      state.players[0].hp,
      +state.players[0].dead,
    ],
    f: state && packFighter(state.players[1]),
    w: state ? rows.map((row) => packPose(row, state.tick)) : [],
    x: events.map(packEvent),
  })
  let rows = poses
  let packet = build(rows)
  while (JSON.stringify(packet).length > packetLimit) {
    const type = expendable.find((type) => events.some((e) => e.type === type))
    if (type) events.splice(events.findIndex((e) => e.type === type), 1)
    else if (rows.length > 1) rows = rows.slice(1)
    else break
    packet = build(rows)
  }
  return packet
}

function readCommon(x: Record<string, unknown>): Common | null {
  const { v, s, u, r, q, e, h, b } = x
  if (!id(s) || !id(u) || !whole(r) || !num(q)) return null
  const echo = Array.isArray(e) && e.length === 2 && e.every(num) ? ([e[0], e[1]] as [number, number]) : null
  return { v: v as number, s, u, r, q, e: echo, h: h === 1 ? 1 : 0, b: b === 1 ? 1 : 0 }
}

// Reads just enough to tell what kind of page is talking and which build it runs.
export function peek(x: unknown): { k: 'h' | 'g'; v: number } | null {
  return object(x) && (x.k === 'h' || x.k === 'g') && whole(x.v) ? { k: x.k, v: x.v } : null
}

export function readGuest(x: unknown): GuestPacket | null {
  if (!object(x) || x.k !== 'g' || x.v !== version) return null
  const head = readCommon(x)
  const i = unpackInputs(x.i)
  if (!head || !i || !whole(x.m) || !whole(x.ep) || !whole(x.a)) return null
  return { ...head, k: 'g', m: x.m, ep: x.ep, a: x.a, y: x.y === 1 ? 1 : 0, i }
}

export function readHost(x: unknown): HostPacket | null {
  if (!object(x) || x.k !== 'h' || x.v !== version) return null
  const head = readCommon(x)
  if (!head || !whole(x.m)) return null
  const g = object(x.g) && id(x.g.s) && id(x.g.u) ? { s: x.g.s, u: x.g.u } : null
  let state: Snapshot | null = null
  let poses: Pose[] = [],
    events: DuelEvent[] = []
  if (x.st !== null) {
    if (!Array.isArray(x.st) || x.st.length !== 10 || !x.st.every((n) => whole(n))) return null
    const [tick, epoch, phase, until, gravity, a, b, ready, hp, dead] = x.st as number[]
    if (!phases[phase] || gravity < 100 || gravity > 2000) return null
    const guest = readFighter(x.f, gravity)
    if (!guest || !Array.isArray(x.w) || x.w.length > 60 || !Array.isArray(x.x) || x.x.length > 200) return null
    poses = x.w.map((row) => readPose(row, tick)).filter((p) => p !== null)
    events = x.x.map(readEvent).filter((e) => e !== null)
    const p = spawn()
    const last = poses.at(-1)
    if (last) {
      const { t: _t, reload: _r, ...at } = last
      Object.assign(p, at, { gravity })
    }
    state = {
      tick,
      epoch,
      phase: phases[phase],
      until,
      gravity,
      score: [a, b],
      ready: [!!(ready & 1), !!(ready & 2)],
      players: [{ p, gun: new Rifle(), hp: clamp(hp, 0, 100), ack: 0, dead: !!dead }, guest],
    }
  }
  return { ...head, k: 'h', c: x.c === 1 ? 1 : 0, g, m: x.m, state, poses, events }
}
