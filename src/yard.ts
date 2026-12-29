import * as T from 'three'
import { blocks, type Block } from './layout'
import { stoneTextures } from './stone'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// Bake directional shadows into one sand lightmap. The projected silhouette
// of each prism is the union of its roof and the faces away from the sun.
function shadows() {
  const c = document.createElement('canvas')
  c.width = c.height = 1536
  const ctx = c.getContext('2d')!
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.translate(768, 768)
  ctx.scale(24, 24)
  ctx.translate(0, 14)
  for (const b of blocks) {
    const l = b.x - b.w / 2,
      r = l + b.w,
      f = b.z + b.d / 2,
      k = f - b.d
    const a = (b.h + b.y) * 0.32,
      d = (b.h + b.y) * 0.35
    ctx.save()
    ctx.translate(b.x, b.z)
    ctx.rotate(-(b.angle ?? 0))
    ctx.translate(-b.x, -b.z)
    ctx.beginPath()
    ctx.moveTo(l, k)
    ctx.lineTo(r, k)
    ctx.lineTo(r + a, k + d)
    if (!b.ramp) ctx.lineTo(r + a, f + d)
    ctx.lineTo(b.ramp ? r : l + a, b.ramp ? f : f + d)
    ctx.lineTo(l, f)
    ctx.closePath()
    ctx.fillStyle = '#474546'
    ctx.fill()
    ctx.restore()
  }
  ctx.resetTransform()
  ctx.filter = 'blur(1.15px)'
  ctx.drawImage(c, 0, 0)
  const map = new T.CanvasTexture(c)
  map.channel = 1
  return map
}

export function yard() {
  const root = new T.Group(),
    maps = stoneTextures()
  const floor = new T.PlaneGeometry(64, 64)
  floor.rotateX(-Math.PI / 2)
  floor.setAttribute('uv1', floor.attributes.uv.clone())
  maps.floor.repeat.set(16, 16)
  maps.floor.anisotropy = 4
  maps.top.anisotropy = 4
  const ground = new T.Mesh(
    floor,
    new T.MeshBasicMaterial({ map: maps.floor, lightMap: shadows(), lightMapIntensity: Math.PI }),
  )
  ground.position.z = -14
  root.add(ground)
  const parts: { wall: T.BufferGeometry[]; top: T.BufferGeometry[]; ramp: T.BufferGeometry[] } = {
    wall: [],
    top: [],
    ramp: [],
  }
  function prism(b: Block, red = false) {
    const geo = new T.BoxGeometry(b.w, b.h, b.d).toNonIndexed()
    const pos = geo.attributes.position
    for (let face = 0; face < 6; face++) {
      if (red && (face === 2 || face === 3)) continue
      if (face === 3 && b.y === 0) continue
      const top = face === 2,
        side = face < 2
      const type = top ? (b.ramp ? 'ramp' : 'top') : 'wall'
      const scale = top ? (b.ramp ? 6.4 : 3.4) : 3.2
      const xyz: number[] = [],
        uv: number[] = [],
        rgb: number[] = []
      const tint = new T.Color(red ? 0xd07482 : 0xffffff)
      for (let i = face * 6; i < face * 6 + 6; i++) {
        const x = pos.getX(i) + b.x,
          z = pos.getZ(i) + b.z
        const y = b.y + (pos.getY(i) + b.h / 2) * (b.ramp ? 0.5 + (b.z - z) / b.d : 1)
        const cos = Math.cos(b.angle ?? 0),
          sin = Math.sin(b.angle ?? 0)
        xyz.push(b.x + (x - b.x) * cos + (z - b.z) * sin, y, b.z - (x - b.x) * sin + (z - b.z) * cos)
        uv.push((side ? z : x) / scale, (top ? -z : y) / scale)
        let light = [0.38, 0.42, 1, 0.095, 0.56, 0.65][face]
        if (!top && y < 0.01) light *= 0.8
        if (b.y === 0 && b.h === 2.85) light *= 0.3 // dim, but a dark uniform must still show against it
        rgb.push(tint.r * light, tint.g * light, tint.b * light)
      }
      const g = new T.BufferGeometry()
      for (const [key, list, size] of [
        ['position', xyz, 3],
        ['uv', uv, 2],
        ['color', rgb, 3],
      ] as const)
        g.setAttribute(key, new T.Float32BufferAttribute(list, size))
      parts[type].push(g)
    }
  }
  for (const b of blocks) {
    prism(b)
    if (b.band) {
      // Align a two-course stripe to the same mortar grid as the wall.
      prism(
        { ...b, w: b.w + 0.009, d: b.d + 0.009, h: 0.64, y: Math.round((b.y + b.h - b.band) / 0.32) * 0.32 },
        true,
      )
    }
  }
  for (const key of Object.keys(parts) as (keyof typeof parts)[]) {
    const geom = mergeGeometries(parts[key])
    root.add(new T.Mesh(geom, new T.MeshBasicMaterial({ map: maps[key], vertexColors: true })))
  }
  return root
}
