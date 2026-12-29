import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three'

type Surface = 'wall' | 'top' | 'floor' | 'ramp'

// Surface colours under the yard's unshaded white light.
const palette = {
  wall: [184, 157, 128],
  top: [190, 164, 136],
  floor: [182, 155, 130],
  ramp: [162, 151, 146],
}

// Periodic value noise. Each octave wraps at its own lattice boundary,
// including the samples just outside the tile used for the stone relief.
function field(n: number, random: () => number) {
  const samples = Float32Array.from({ length: n * n }, random)
  return (u: number, v: number) => {
    const x = u * n,
      y = v * n
    const ix = Math.floor(x),
      iy = Math.floor(y)
    const fx = x - ix,
      fy = y - iy
    const left = (ix + n) % n,
      right = (left + 1) % n
    const top = ((iy + n) % n) * n,
      bottom = (top + n) % (n * n)
    const a = samples[top + left] * (1 - fx) + samples[top + right] * fx
    const b = samples[bottom + left] * (1 - fx) + samples[bottom + right] * fx
    return a * (1 - fy) + b * fy
  }
}

function paint(surface: Surface, seed: number): CanvasTexture {
  const canvas = document.createElement('canvas')
  const wall = surface === 'wall'
  const sand = surface === 'floor'
  const size = wall || surface === 'top' ? 160 : 320
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const pixels = ctx.createImageData(size, size)
  const [r, g, b] = palette[surface]
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
  const cloud = field(8, random),
    stain = field(23, random)
  const pebble = field(size / 4, random),
    grain = field(size / 2, random)
  const mineral = field((size / 3) | 0, random)
  const blocks = field(10, random)

  for (let y = 0; y < size; ++y) {
    for (let x = 0; x < size; ++x) {
      const u = (x + 0.5) / size,
        v = (y + 0.5) / size
      const fine = grain(u, v),
        coarse = pebble(u, v),
        hue = mineral(u, v)
      const fleck = random()
      // Light and shade on grit, plus irregular patches of ochre and pale quartz.
      const glint = grain(u - 1 / size, v - 1 / size) - fine
      let tone =
        cloud(u, v) * 8 + stain(u, v) * 13 + coarse * 14 + fine * 17 + fleck * 14 + glint * 8 + hue * 10
      let warmth = hue * 8 - coarse * 4 + fleck * 2
      if (sand || surface === 'ramp') {
        tone *= 0.82
        warmth *= sand ? 0.64 : 0.33
      }
      if (wall) {
        // Rough-cut 2:1 sandstone blocks, offset half a length on alternate
        // courses. The top lip catches light above a recessed mortar joint.
        const row = Math.floor(v * 10)
        const colX = (u * 5 + (row % 2) * 0.5) % 5
        const stone = blocks(Math.floor(colX) / 10, row / 10)
        const dy = (v * 10 - row) * 16 + coarse * 0.35 + fleck * 0.3
        const dx = (colX % 1) * 32 + hue * 0.45 + fine * 0.4
        const edge = Math.min(dy, 16 - dy, dx, 32 - dx)
        const seam = Math.max(0, 1 - edge / (1.35 + 0.45 * fine))
        const lip = Math.max(0, 1 - Math.abs(dy - 1.55))
        tone += stone * 8 - seam * (33 + 7 * fleck) + lip * 12
        warmth -= stone * 2
      }
      const i = (y * size + x) * 4
      pixels.data[i] = r + tone + warmth
      pixels.data[i + 1] = g + tone * 0.97
      pixels.data[i + 2] = b + tone * 0.93 - warmth * 0.8
      pixels.data[i + 3] = 255
    }
  }
  ctx.putImageData(pixels, 0, 0)
  const texture = new CanvasTexture(canvas)
  texture.name = surface
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = texture.wrapT = RepeatWrapping
  return texture
}

export function stoneTextures(): Record<Surface, CanvasTexture> {
  return {
    wall: paint('wall', 907),
    top: paint('top', 451),
    floor: paint('floor', 679),
    ramp: paint('ramp', 361),
  }
}
