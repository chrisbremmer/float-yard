import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import * as T from 'three'
import { wallDistance } from '../src/ballistics.ts'
import { blocks, height } from '../src/layout.ts'
import { advance, spawn } from '../src/move.ts'

const random = (seed) => () => (seed = Math.imul(48271, seed) >>> 0) / 4294967296

test('bullets stop where the yard is drawn', async () => {
  // yard.ts is written for Vite, so supply its extensions and a blank canvas.
  const hook = `export async function resolve(s, c, next) {
    try { return await next(s, c) } catch (e) { if (s[0] === '.') return next(s + '.ts', c); throw e }
  }`
  register('data:text/javascript,' + encodeURIComponent(hook))
  const blank = new Proxy(
    {},
    {
      get: (o, k) =>
        o[k] ??
        ((...a) =>
          k === 'createImageData' || k === 'getImageData'
            ? { data: new Uint8ClampedArray((a[2] ?? a[0]) * (a[3] ?? a[1]) * 4) }
            : { addColorStop() {} }),
    },
  )
  const { document } = globalThis
  globalThis.document = { createElement: () => ({ getContext: () => blank }) }
  let root
  try {
    root = (await import('../src/yard.ts')).yard()
  } finally {
    if (document) globalThis.document = document
    else delete globalThis.document
  }
  root.updateMatrixWorld(true)
  const r = random(1),
    ray = new T.Raycaster()
  let hits = 0
  for (let i = 0; i < 4000; i++) {
    const o = { x: r() * 40 - 20, y: 0.05 + r() * 8, z: r() * 53 - 41 }
    const a = r() * 7,
      e = r() * 2 - 1
    const v = new T.Vector3(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e))
    const solid = wallDistance(o, v)
    const x = o.x + v.x * solid,
      z = o.z + v.z * solid
    // Inside a block, or past the edge of the drawn sand
    if (!solid || !(Math.abs(x) < 31 && z > -45 && z < 17)) continue
    ray.set(new T.Vector3(o.x, o.y, o.z), v)
    const drawn = ray.intersectObject(root, true)[0]?.distance
    // Painted bands stand 4.5 mm proud, which a grazing ray stretches.
    assert.ok(Math.abs(drawn - solid) < 0.15, JSON.stringify({ o, v, drawn, solid }))
    hits++
  }
  assert.ok(hits > 1000, String(hits))
})

test('running, hopping and crouching at random never ends up inside a block or trapped', () => {
  for (const gravity of [400, 700, 800]) {
    const r = random(gravity)
    const p = { ...spawn(), gravity }
    let from = { ...p }
    for (let i = 0; i < 20000; i++) {
      if (i % 40 === 0) p.yaw = r() * 7
      const keys = new Set(['KeyW'])
      if (i % 200 < 120) keys.add('Space')
      if (i % 170 < 50) keys.add('KeyC')
      advance(p, keys)
      for (const b of blocks) {
        const c = Math.cos(b.angle ?? 0),
          s = Math.sin(b.angle ?? 0),
          x = p.x - b.x,
          z = p.z - b.z
        const over = Math.abs(x * c - z * s) < b.w / 2 + 0.339 && Math.abs(x * s + z * c) < b.d / 2 + 0.339
        const hull = p.duck ? Math.max(1, p.eye + 0.05) : 1.8
        // Ramps may be stepped onto, one step at a time.
        const low = height(b, p.z - 0.34) - p.y <= (b.ramp ? 0.19 : 0.001)
        assert.ok(!over || low || b.y >= p.y + hull - 0.001, JSON.stringify([gravity, i, p, b]))
      }
      if (i % 3000 === 2999) {
        assert.ok(Math.hypot(p.x - from.x, p.z - from.z) > 0.3, 'stuck at ' + [p.x, p.y, p.z])
        from = { ...p }
      }
    }
  }
})
