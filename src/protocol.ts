import { advance, type Player } from './move.ts'
import { Rifle, type Cue, type Shot } from './rifle.ts'

// Shared vocabulary for both ends of a duel. See docs/multiplayer.md.
// Seat 0 is always the host. The host's page runs the only authoritative Duel.
export type Seat = 0 | 1
export type Phase = 'waiting' | 'countdown' | 'live' | 'down' | 'over' | 'paused'

// One 120 Hz command. A player only ever moves by executing its own commands,
// so prediction and authority run the same steps in the same order.
export type Input = {
  n: number // 1, 2, 3… restarting every epoch
  keys: number
  yaw: number
  pitch: number
  trigger: boolean
  press: boolean
  reload: boolean
  view: number // opponent's timeline position on this shooter's screen
  at: number // host tick when issued, as estimated by the sender
}

// Timelines. A pose is stamped with its owner's clock `t`: the duel tick for
// the host, the command number `n` for the guest. `Input.view` is in the
// opponent's timeline, so a rewind is exact however bursty delivery was.
export type Pose = Pick<
  Player,
  'x' | 'y' | 'z' | 'vx' | 'vy' | 'vz' | 'yaw' | 'pitch' | 'eye' | 'duck' | 'ground' | 'tuck'
> & {
  t: number
  reload: number // -1, or 0..1 through a magazine change
}

export type DuelEvent = {
  id: number // increasing across the whole session, for exactly-once delivery
  type: 'shot' | 'hit' | 'kill' | 'point' | 'jump' | 'land' | 'step' | 'reload'
  seat: Seat // who did it. For 'point', who won it
  t: number // position in that seat's timeline
  draw?: boolean // 'point' only: a trade, nobody scores
  head?: boolean
  damage?: number
  x?: number
  y?: number
  z?: number
}

export type Fighter = { p: Player; gun: Rifle; hp: number; ack: number; dead: boolean }
export type Snapshot = {
  tick: number
  epoch: number
  phase: Phase
  until: number // tick at which countdown or down ends
  gravity: number
  score: [number, number]
  ready: [boolean, boolean]
  players: [Fighter, Fighter]
}

export type Rival = Pose & { dead: boolean; shotAge: number; deadAge: number }

// What the renderer, HUD and lobby may use. Host and guest look identical.
export interface Session {
  readonly seat: Seat
  readonly code: string
  readonly gravity: number
  readonly player: Player // predicted (guest) or authoritative (host) local player
  readonly gun: Rifle
  readonly correction: { x: number; y: number; z: number } // add to the camera only
  readonly link: 'joining' | 'waiting' | 'up' | 'stalled' | 'closed'
  readonly message: string // short, human, '' when there is nothing to say
  readonly phase: Phase
  readonly remaining: number // seconds left in countdown
  readonly score: readonly [number, number]
  readonly hp: readonly [number, number]
  readonly ready: readonly [boolean, boolean]
  readonly rivalAway: boolean // their page is hidden
  readonly ping: number // full app-to-app round trip in ms, waits included
  readonly rate: number // updates received per second
  onCue: (cue: Cue) => void // local reload and dry-fire sounds
  onEvent: (event: DuelEvent) => void // deduplicated. Rival events fire in step with their drawn pose
  // One fixed 120 Hz step. Returns a shot the instant it is fired locally.
  tick(keys: ReadonlySet<string>, trigger: boolean, press: boolean, reload: boolean): Shot | undefined
  update(now: number): void // once per frame, before drawing
  rival(): Rival | null // smoothed for this frame
  setReady(): void
  setAway(away: boolean): void
  leave(): void
}

const codes = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyC', 'ShiftLeft']
const table = Array.from({ length: 128 }, (_, i) => new Set(codes.filter((_, k) => i & (1 << k))))
export function mask(keys: ReadonlySet<string>) {
  let bits = 0
  for (let i = 0; i < codes.length; i++) if (keys.has(codes[i])) bits |= 1 << i
  if (keys.has('ControlLeft')) bits |= 32
  if (keys.has('ShiftRight')) bits |= 64
  return bits
}

// Angles are rounded before anyone simulates them. The sender must predict with
// exactly the value that arrives, or the two ends drift apart.
const turn = Math.PI * 2
export const yawSteps = 2 ** 24
export const pitchSteps = 2 ** 15
export function quantizeYaw(yaw: number) {
  const step = Math.round((((yaw % turn) + turn) % turn) * (yawSteps / turn)) % yawSteps
  return step * (turn / yawSteps)
}
export function quantizePitch(pitch: number) {
  return Math.round(pitch * (pitchSteps / 1.6)) * (1.6 / pitchSteps)
}

// Simulation on each end must advance the same rifle, even across empty ticks.
// Seed per round fired, never per network message or time of delivery.
export function simulate(
  p: Player,
  gun: Rifle,
  input: Input,
  cue: (c: Cue) => void = () => {},
): Shot | undefined {
  p.yaw = input.yaw
  p.pitch = input.pitch
  advance(p, table[input.keys])
  if (input.reload) gun.reload()
  if (input.press) gun.press()
  let seed = Math.imul(gun.fired + 1, 0x9e3779b1)
  return gun.tick(p, input.trigger, cue, () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 4294967296
  })
}
