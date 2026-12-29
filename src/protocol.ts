import { advance, type Player } from './move.ts'
import { Rifle, type Cue, type Shot } from './rifle.ts'

export type Seat = 0 | 1
export type Input = {
  n: number
  keys: number
  yaw: number
  pitch: number
  trigger: boolean
  press: boolean
  reload: boolean
  view: number
}
export type Packet = { type: 'input'; epoch: number; inputs: Input[] } | { type: 'ready' }
export type DuelEvent = {
  type: 'shot' | 'hit' | 'jump' | 'land' | 'step' | 'reload'
  seat: Seat
  head?: boolean
  damage?: number
  x?: number
  y?: number
  z?: number
}
export type Fighter = { p: Player; gun: Rifle; hp: number; ack: number }
export type Snapshot = {
  type: 'state'
  tick: number
  epoch: number
  phase: 'waiting' | 'countdown' | 'live' | 'over'
  remaining: number
  score: number[]
  ready: boolean[]
  players: Fighter[]
  events: DuelEvent[]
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
