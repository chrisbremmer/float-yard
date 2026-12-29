// World units are metres. Negative Z points down the long axis of the yard.
export type Block = {
  x: number
  z: number
  w: number
  d: number
  y: number
  h: number
  band?: number
  ramp?: boolean
  angle?: number
}
export const blocks: Block[] = []
function box(x: number, z: number, w: number, d: number, h: number, band?: number, y = 0) {
  blocks.push({ x, z, w, d, y, h, band })
}
function incline(x: number, z: number, w: number, d: number, h: number) {
  blocks.push({ x, z, w, d, h, y: 0, ramp: true })
}
// Stepping stones
box(-0.81, -11.2, 1.4, 1.4, 3.2, 1.61)
box(1.43, -20.3, 1.5, 1.5, 3.28, 1.61)
box(3.55, -28, 1.36, 1.36, 3.05, 1.38)
for (const b of blocks) b.angle = -0.135
// Twin towers and the sight port in the back parapet
for (const x of [-2.15, 12.25]) box(x, -35, 4.5, 5, 5.85, 1.9)
for (const x of [1.98, 8.12]) box(x, -35.6, 3.76, 2.6, 5.85, 1.9)
box(5.05, -35.6, 2.38, 2.6, 2.95)
box(5.05, -35.6, 2.38, 2.6, 0.74, undefined, 5.11)
for (const [x, z] of [
  [-5.75, -24],
  [9.55, -21.1],
]) {
  incline(x, z - 3.1, 2.4, 6.2, 2.95)
  box(x, z - 7.45, 2.4, 2.5, 2.95)
}
// Covered flanks, split at the openings for solid walls and overhead clearance.
for (const [x, z, s] of [
  [-10.95, -22.3, -1],
  [11, -19.4, 1],
]) {
  box(x + s * 1.85, z, 4.1, 6.8, 3.68, 1.97, 2.85)
  for (const end of [-1, 1]) box(x + s * 1.85, z + 2.94 * end, 4.1, 0.92, 2.85)
  box(x + s * 3.55, z, 0.7, 5, 2.85)
  box(x + s * 2.7, z - 4.45, 5.5, 2.1, 3.35, 1.5)
  if (s < 0) box(x - 2.35, z + 5.8, 3.75, 4.8, 5.48, 2.2)
}
box(-3.57, -2.33, 5.5, 2.12, 5.94, 1.4)
blocks.at(-1)!.angle = -0.085
box(7.02, -5.3, 5.1, 3.8, 6.03, 1.67)
box(-4.54, -5.4, 1.65, 1.65, 3.2, 1.4)
// Home deck and a return path from the sand
box(0, 2.1, 5.7, 6.2, 6, 1.2)
for (const s of [-1, 1]) {
  box(4.1 * s, 3.95, 2.5, 2.5, 6)
  incline(s * 7.18, 2, 2, 6, 2)
  box(s * 7.18, -2.25, 2, 2.5, 2)
  if (s < 0) box(-7.18, -4.7, 2, 2.4, 3.9, 1.5)
  else box(5.82, 1.5, 0.91, 2.4, 4.0, 1.25)
  box(10 * s, -2.8, 2.6, 2.6, 3.8, 1.3)
  box(s * 15, -8, 2, 12, 3.4, 1.3)
  box(s * 11, 7, 4, 2, 2.4, 1.15)
}
export function height(b: Block, z: number) {
  return b.y + b.h * (b.ramp ? Math.min(1, Math.max(0, 0.5 + (b.z - z) / b.d)) : 1)
}
