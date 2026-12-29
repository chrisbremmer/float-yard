import * as THREE from 'three'

type Point = [number, number, number]
type Profile = [number, number][]
type Ring = [number, number, number, number, number, number?]

// A single small tiling field of painted wear. Geometry supplies the bevels,
// contact darkening, fabric folds and color blocking separately.
function grain() {
  let state = 1705
  const unit = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5
  const side = 128
  const pixels = new Uint8Array(side * side * 4)
  const layers = [8, 16, 32, 64, 128].map((n) => {
    const values = Float32Array.from({ length: n * n }, unit)
    return (x: number, y: number) => {
      const u = (x * n) / side,
        v = (y * n) / side
      const i = Math.floor(u),
        j = Math.floor(v)
      const row = (k: number) => values[k * n + i] * (1 - u + i) + values[k * n + ((i + 1) % n)] * (u - i)
      return row(j) * (1 - v + j) + row((j + 1) % n) * (v - j)
    }
  })
  for (let i = 0; i < side * side; i++) {
    const x = i % side,
      y = i >> 7
    const lum = 190 + layers.reduce((v, f, k) => v + f(x, y) * [52, 73, 74, 60, 34][k], 0)
    for (let c = 0; c < 3; c++) pixels[i * 4 + c] = Math.min(255, lum + unit() * 8)
    pixels[i * 4 + 3] = 255
  }
  const texture = new THREE.DataTexture(pixels, side, side)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

export function createWeapon(): THREE.Group {
  // Model coordinates below are millimeters, +Y down, +Z toward the muzzle.
  const vertices: number[] = [],
    colors: number[] = [],
    uv: number[] = []
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, map: grain(), side: THREE.DoubleSide })
  const group = new THREE.Group(),
    magazine = new THREE.Group(),
    hand = new THREE.Group(),
    bolt = new THREE.Group()
  group.add(magazine, hand, bolt)
  const flush = (parent: THREE.Group) => {
    const geometry = new THREE.BufferGeometry()
    const position = new THREE.Float32BufferAttribute(vertices, 3)
    geometry.setAttribute('position', position)
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    const mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false
    parent.add(mesh)
    vertices.length = colors.length = uv.length = 0
    return position
  }
  function quad(a: Point, b: Point, c: Point, d: Point, hex: number, l = 1, r = l) {
    const color = new THREE.Color(hex).multiplyScalar(1.36)
    const ab = b.map((v, i) => v - a[i]),
      ac = c.map((v, i) => v - a[i])
    const normal = new THREE.Vector3(...ab).cross(new THREE.Vector3(...ac))
    const largest = Math.max(Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z))
    for (const p of [a, b, c, a, c, d]) {
      const intensity = p === b || p === c ? r : l
      colors.push(color.r * intensity, color.g * intensity, color.b * intensity)
      vertices.push(p[0] / 1000, -p[1] / 1000, -p[2] / 1000)
      uv.push(
        (largest === Math.abs(normal.x) ? p[1] : p[0]) / 187,
        (largest === Math.abs(normal.z) ? p[1] : p[2]) / 187,
      )
    }
  }
  function bridge(a: Point[], b: Point[], palette: number[], l = 1, r = l) {
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length
      quad(a[i], b[i], b[j], a[j], palette[i % palette.length], l, r)
    }
  }
  function cap(a: Point[], hex: number) {
    for (let i = 2; i < a.length; i++) quad(a[0], a[i - 1], a[i], a[0], hex)
  }
  // Extrude a faceted profile through (X, top Y, depth, width, height, shade).
  function shell(profile: Profile, rings: Ring[], palette: number[], end: number) {
    let previous: Point[] = []
    rings.forEach(([x, y, z, w, h, s], i) => {
      const rim = profile.map(([u, v]): Point => [x + w * u, y + h * v, z])
      if (i) bridge(previous, rim, palette, rings[i - 1][5], s)
      else cap(rim, end)
      previous = rim
    })
    cap(previous, end)
  }
  const bevel: Profile = [
    [-0.35, 0],
    [0.35, 0],
    [0.39, 0.025],
    [0.49, 0.2],
    [0.5, 0.23],
    [0.5, 0.83],
    [0.38, 1],
    [-0.38, 1],
    [-0.5, 0.83],
    [-0.5, 0.23],
    [-0.49, 0.2],
    [-0.39, 0.025],
  ]
  const steel = [
    0x484347, 0x585256, 0x373334, 0x2a2728, 0x282526, 0x1c1a19, 0x100f10, 0x191818, 0x282526, 0x4b4647,
    0x433f41, 0x71686a,
  ]
  const oval: Profile = Array.from({ length: 12 }, (_, i) => {
    const t = (i * Math.PI) / 6 - Math.PI / 2 - Math.PI / 12
    return [Math.cos(t) / 2, 0.5 + Math.sin(t) / 2]
  })
  const gunmetal = [
    0x514b4d, 0x39363a, 0x2f2c2c, 0x242222, 0x211f21, 0x151314, 0x100e0e, 0x151415, 0x1e1c1f, 0x302e30,
    0x413e42, 0x565055,
  ]
  // Barrel and muzzle collar
  shell(
    oval,
    [
      [141, 158, 1260, 34, 34],
      [154, 151, 930, 45, 45],
    ],
    gunmetal,
    0x302e31,
  )
  shell(
    oval,
    [
      [141, 155, 1240, 41, 41, 0.45],
      [142, 154, 1210, 43, 43, 1],
      [143, 154, 1198, 43, 43, 0.4],
      [143, 155, 1193, 40, 40, 0.35],
    ],
    gunmetal,
    0x201e20,
  )

  // Ribbed olive handguard
  const olive = [
    0x716747, 0x776b49, 0x4c452f, 0x393727, 0x373122, 0x221f16, 0x131109, 0x211d11, 0x3d3726, 0x50492f,
    0x585137, 0x857958,
  ]
  const guards: Ring[] = [
    [154, 128, 973, 84, 108, 0.5],
    [154, 124, 949, 88, 112, 1],
  ]
  for (let i = 0; i < 7; i++) {
    for (const [phase, amount, shade] of [
      [0, 0, 0.55],
      [0.13, 1, 1.3],
      [0.64, 1, 0.95],
      [0.81, 0, 0.65],
    ]) {
      const t = (i + phase) / 7
      guards.push([
        154 + 3 * t,
        126 - 19 * t - 2 * amount,
        946 - 349 * t,
        84 - 20 * t + 4 * amount,
        108 - 8 * t,
        shade,
      ])
    }
  }
  guards.push([157, 106, 597, 65, 98, 0.7], [157, 103, 582, 68, 101, 1.35], [157, 104, 574, 68, 101, 0.72])
  shell(bevel, guards, olive, 0x14130e)
  // Receiver, rear cover, lower body and magazine
  shell(
    bevel,
    [
      [157, 110, 580, 49, 129, 0.5],
      [160, 105, 432, 51, 129, 1],
      [164, 101, 283, 56, 127, 1],
      [164, 101, 280, 56, 127, 1.5],
      [164, 102, 278, 55, 126, 0.85],
    ],
    steel,
    0x191616,
  )
  shell(
    bevel,
    [
      [164, 110, 280, 49, 104],
      [165, 110, 130, 49, 104],
    ],
    steel,
    0x292625,
  )
  shell(
    bevel,
    [
      [156, 131, 580, 66, 51, 0.4],
      [156, 128, 507, 62, 52],
    ],
    gunmetal,
    0x292729,
  )
  shell(
    bevel,
    [
      [155, 157, 549, 67, 100],
      [155, 160, 459, 67, 116],
    ],
    steel,
    0x201f20,
  )
  const strip: Profile = [
    [-0.44, 0],
    [0.44, 0],
    [0.5, 0.04],
    [0.5, 0.96],
    [0.44, 1],
    [-0.44, 1],
    [-0.5, 0.96],
    [-0.5, 0.04],
  ]
  const flat = [0x4e484a, 0x595253, 0x272529, 0x191719, 0x181517, 0x1d1c1c, 0x282628, 0x625d60]
  shell(
    strip,
    [
      [119, 158, 504, 9, 120],
      [119, 158, 424, 9, 120],
    ],
    flat,
    0x373336,
  )
  shell(
    strip,
    [
      [135, 160, 377, 9, 10, 0.55],
      [132, 157, 370, 11, 12, 1.1],
      [132, 157, 333, 11, 12],
      [135, 160, 328, 9, 10, 0.48],
    ],
    [0x81443a, 0xa55d4e, 0x40221a, 0x44231f, 0x361c17, 0x5b2d27, 0x5e2e24, 0x9b635a],
    0x4d2a24,
  )
  function rivet(x: number, y: number, z: number, r: number) {
    const disc = (depth: number, scale: number): Point[] =>
      oval.map(([u, v]) => [depth, y + (v - 0.5) * scale, z + u * scale])
    const face = disc(x - 2, r * 1.5)
    bridge(disc(x, 2 * r), face, gunmetal)
    cap(face, 0x383437)
  }
  rivet(114.6, 183, 427, 5)
  rivet(114.6, 214, 431, 6)
  rivet(135.6, 148, 294, 5)

  // Open twin-guard irons, with separate front post
  function sight(x: number, y: number, z: number, w: number, front: boolean) {
    if (front)
      shell(
        strip,
        [
          [x, y + 53, z + 27, w - 2, 25],
          [x, y + 53, z - 2, w - 2, 25],
        ],
        flat,
        0x242021,
      )
    const mount: Ring[] = [
      [x, y + 30, z + 29, w, 32, 0.6],
      [x, y + 30, z + 15, w, 32],
      [x, y + 37, z, w, 26],
      [x, y + 39, z - 3, w, 24, 0.7],
    ]
    shell(strip, mount, flat, 0x211e20)
    const plate = (offset: number, top: number, width: number) => {
      shell(
        strip,
        [
          [x + offset, y + top, z + 27, width, 32 - top],
          [x + offset, y + top, z + 15, width, 32 - top],
        ],
        flat,
        0x211e20,
      )
    }
    plate(0, front ? 17 : 11, w)
    for (const sign of [-1, 1]) plate(sign * w * 0.37, 0, w * 0.26)
    if (front) plate(0, 13, 3)
  }
  sight(154, 55, 934, 28, true)
  sight(162, 49, 322, 29, false)

  // Magazine well, stamped rails and channel on the left receiver.
  shell(
    strip,
    [
      [156, 242, 553, 69, 26],
      [156, 246, 456, 69, 31],
    ],
    gunmetal,
    0x282425,
  )
  shell(
    strip,
    [
      [132, 132, 502, 8, 17],
      [132, 127, 386, 8, 17],
    ],
    gunmetal,
    0x1c1919,
  )
  flush(group)
  shell(
    bevel,
    [
      [125, 133, 498, 20, 15],
      [125, 134, 463, 20, 15],
    ],
    steel,
    0x323033,
  )
  shell(
    oval,
    [
      [101, 131, 490, 39, 17],
      [101, 131, 478, 39, 17],
    ],
    steel,
    0x4e4644,
  )
  flush(bolt)
  // Removable curved box. Cap and two pressed ribs become visible as it clears the well.
  shell(
    bevel,
    [
      [157, 214, 545, 56, 188],
      [157, 214, 465, 56, 188],
    ],
    gunmetal,
    0x2a2827,
  )
  shell(
    strip,
    [
      [157, 390, 551, 61, 16],
      [157, 390, 461, 61, 16],
    ],
    steel,
    0x201d1c,
  )
  for (const z of [484, 510, 536])
    shell(
      strip,
      [
        [128, 263, z, 5, 111],
        [128, 263, z - 10, 5, 111],
      ],
      steel,
      0x181616,
    )
  shell(
    strip,
    [
      [157, 364, 546, 59, 13],
      [157, 364, 464, 59, 13],
    ],
    olive,
    0x695e3f,
  )
  shell(
    strip,
    [
      [157, 219, 543, 59, 12],
      [157, 219, 467, 59, 12],
    ],
    steel,
    0x191716,
  )
  shell(
    oval,
    [
      [149, 207, 539, 13, 13],
      [149, 207, 473, 13, 13],
    ],
    olive.map(() => 0xbe9555),
    0x795235,
  )
  flush(magazine)
  // Support hand. Loft cross sections along the arm, shaping cuff, wrist and palm.
  const skin = [
    0xd5986b, 0xe2a479, 0xd3956b, 0xbc855e, 0x8e5a40, 0x774835, 0x66402e, 0x804d35, 0xb57d58, 0xcc8e61,
    0xe5a172, 0xe6a675,
  ]
  const glove = [
    0x2c2726, 0x2b2828, 0x242121, 0x161313, 0x131112, 0x121111, 0x100f10, 0x111011, 0x161413, 0x1d1b1a,
    0x24201f, 0x272325,
  ]
  const cloth = [
    0x5f5937, 0x554f33, 0x4a442e, 0x3f3b28, 0x342f21, 0x292519, 0x242115, 0x282515, 0x34321d, 0x414027,
    0x545334, 0x68603c,
  ]
  function arm(rings: Ring[], palette: number[]) {
    let prev: Point[] = []
    rings.forEach(([x, y, z, w, h, s], i) => {
      const rim = oval.map(([u, v]): Point => [
        x + 0.86 * w * u - 0.36 * h * (v - 0.5),
        y + 0.51 * w * u + 0.61 * h * (v - 0.5),
        z + 0.71 * h * (v - 0.5),
      ])
      if (i) bridge(prev, rim, palette, rings[i - 1][5], s)
      else cap(rim, palette[1])
      prev = rim
    })
    cap(prev, palette[4])
  }
  arm(
    [
      [-149, 497, 255, 160, 145, 0.43],
      [-25, 345, 413, 132, 116, 0.65],
      [19, 285, 467, 122, 100, 1],
      [44, 256, 506, 112, 94, 0.72],
      [45, 255, 506, 111, 94, 0.4],
      [49, 250, 512, 116, 98, 1.2],
      [64, 233, 551, 100, 91, 0.98],
      [66, 233, 552, 96, 89, 0.8],
    ],
    cloth,
  )
  const sleeve = flush(hand)
  arm(
    [
      [64, 240, 544, 85, 80, 0.75],
      [80, 219, 591, 78, 76],
      [95, 214, 609, 75, 71, 0.53],
    ],
    skin,
  )
  arm(
    [
      [95, 229, 589, 87, 91, 0.47],
      [96, 226, 595, 98, 95],
      [96, 217, 609, 96, 92, 0.9],
      [96, 216, 611, 93, 91, 0.52],
      [96, 213, 617, 99, 95, 1.15],
      [104, 201, 669, 109, 110],
      [115, 190, 702, 88, 80, 0.8],
      [136, 184, 729, 64, 58, 0.65],
    ],
    glove,
  )
  shell(
    oval,
    [
      [86, 164, 650, 32, 50],
      [85, 154, 707, 34, 42, 0.98],
      [90, 153, 720, 31, 37, 0.68],
      [91, 153, 724, 32, 39, 1.0],
      [99, 148, 754, 31, 36],
      [107, 150, 763, 16, 26, 0.69],
    ],
    skin,
    0xa16e50,
  )
  // The leather wraps the base of the thumb and folds across the wrist strap.
  shell(
    oval,
    [
      [88, 176, 638, 48, 45, 0.55],
      [82, 162, 665, 44, 63, 1.14],
      [83, 159, 692, 42, 64, 0.75],
    ],
    glove,
    0x1c1715,
  )
  arm(
    [
      [96, 228, 592, 98, 101, 0.61],
      [96, 219, 605, 105, 100, 1.1],
      [96, 215, 612, 103, 99, 0.64],
    ],
    glove,
  )
  shell(
    oval,
    [
      [70, 196, 635, 30, 42, 0.5],
      [70, 182, 659, 30, 60, 1.26],
      [72, 181, 680, 29, 49, 0.77],
    ],
    glove,
    0x211d1e,
  )
  // Knuckle arcs curve below the handguard and connect both sides of the hand.
  for (let i = 0; i < 4; i++) {
    const z = 658 + i * 29
    shell(
      oval,
      [
        [163, 193, z, 92, 52],
        [163, 192, z + 26, 92, 54],
      ],
      glove,
      0x181819,
    )
    shell(
      oval,
      [
        [165, 163, z, 83, 51],
        [165, 162, z + 25, 85, 54],
      ],
      glove,
      0x1e1d1e,
    )
    shell(
      oval,
      [
        [192, 153 + i * 1.2, z, 25, 33, 0.56],
        [192, 145 + i * 1.2, z + 5, 30, 40, 1.05],
        [192, 146 + i * 1.2, z + 18, 30, 41, 1],
        [192, 151 + i * 1.2, z + 24, 24, 34, 0.77],
      ],
      skin,
      0x895336,
    )
  }

  flush(hand)
  rigs.set(group, { hand, magazine, bolt, sleeve, rest: new Float32Array(sleeve.array) })
  return group
}

type Rig = {
  hand: THREE.Group
  magazine: THREE.Group
  bolt: THREE.Group
  sleeve: THREE.Float32BufferAttribute
  rest: Float32Array
}
const rigs = new WeakMap<THREE.Group, Rig>()
const receiver = new THREE.Vector3(0.162, -0.16, -0.32)
const palm = new THREE.Vector3(0.154, -0.188, -0.705)
const grip = new THREE.Vector3(0.157, -0.332, -0.506)
const offset = new THREE.Vector3(),
  held = new THREE.Vector3(),
  elbow = new THREE.Vector3()
const inverse = new THREE.Matrix4()
const smooth = THREE.MathUtils.smoothstep
function around(part: THREE.Group, pivot: THREE.Vector3, goal: THREE.Vector3) {
  part.position.copy(pivot).applyQuaternion(part.quaternion).negate().add(goal)
}

// Timestamps are in seconds so the magazine and charging handle hit their
// mechanical stops on the same frame as their associated sound events.
export function poseWeapon(
  gun: THREE.Group,
  time: number,
  bob: number,
  kick: number,
  reload: number,
  duck: number,
  land: number,
) {
  const rig = rigs.get(gun)
  if (!rig) return
  const { hand, magazine, bolt, sleeve, rest } = rig
  const t = reload * 2.3
  const ease = (a: number, b: number) => smooth(t, a, b)
  const window = (a: number, b: number, c: number, d: number) => ease(a, b) - ease(c, d)
  const tilt = window(0.05, 0.43, 1.47, 2.23)
  const up = window(0.08, 0.48, 1.52, 2.21)
  const gripWeight = window(0.12, 0.39, 1.44, 1.72)
  const release = window(0.44, 0.85, 0.93, 1.38)
  const racking = window(1.45, 1.72, 1.88, 2.22)
  const slide = window(1.735, 1.85, 1.86, 1.925)
  const take = window(0.05, 0.21, 0.21, 0.39)
  const seat = window(1.3, 1.38, 1.38, 1.52)
  const settle = window(1.94, 2.18, 2.18, 2.3)
  const sway = Math.sin(time * 8) * bob * (1 - 0.87 * up)
  const lift = Math.sin(time * 16) * bob * (1 - 0.87 * up)
  const snap = kick * kick
  const tug = window(0.44, 0.59, 0.59, 0.82)
  const cradle = window(0.51, 0.83, 0.83, 1.27)
  gun.rotation.set(
    0.028 * kick +
      0.22 * up -
      0.027 * tug +
      0.029 * cradle -
      0.036 * take +
      0.024 * seat -
      0.014 * settle -
      0.024 * land +
      0.008 * lift,
    0.36 * tilt + 0.045 * racking - 0.033 * cradle - 0.006 * snap + 0.007 * sway,
    -0.62 * tilt + 0.048 * tug - 0.045 * cradle + 0.23 * racking + 0.015 * sway - 0.013 * kick,
    'YXZ',
  )
  offset
    .set(
      0.008 * sway + 0.012 * up - 0.013 * racking,
      0.006 * lift +
        0.125 * up -
        0.011 * tug +
        0.003 * cradle -
        0.022 * take +
        0.013 * seat -
        0.015 * land -
        0.004 * duck,
      0.045 * snap - 0.049 * up + 0.016 * take + 0.02 * slide,
    )
    .add(receiver)
  around(gun, receiver, offset)
  magazine.rotation.set(-0.24 * release, 0.16 * release, -0.13 * release)
  held.copy(grip)
  held.y -= 0.418 * release
  held.x -= 0.075 * release + 0.041 * release * ease(0.84, 1.14)
  held.z += 0.108 * release
  around(magazine, grip, held)
  bolt.position.z = 0.093 * slide + 0.044 * snap
  // Follow the magazine through the well. Sweep clear of the receiver
  // while transferring the grip to the handle and then back to the guard.
  const clear = window(0.085, 0.22, 0.22, 0.39) + window(1.45, 1.58, 1.58, 1.72) + window(1.88, 2, 2, 2.22)
  offset.copy(palm).lerp(held, window(0.12, 0.39, 1.72, 1.88))
  offset.lerp(held.set(0.064, -0.178, -0.48 + slide * 0.093), racking)
  offset.x -= 0.107 * clear
  offset.y -= 0.052 * clear
  hand.rotation.set(
    0.98 * gripWeight - 0.24 * release + 0.24 * racking,
    0.16 * release + 0.23 * racking,
    -0.13 * release - 0.32 * racking,
  )
  around(hand, palm, offset)

  // Anchor the proximal end of the sleeve below the camera. The wrist
  // stays attached to the animated glove while the forearm changes angle.
  gun.updateMatrix()
  hand.updateMatrix()
  inverse.multiplyMatrices(gun.matrix, hand.matrix).invert()
  elbow.set(-0.16, -0.49, -0.25).applyMatrix4(inverse)
  elbow.sub(held.set(-0.149, -0.497, -0.255))
  for (let i = 0; i < rest.length; i += 3) {
    const weight = smooth(-rest[i + 1], 0.28, 0.497)
    sleeve.setXYZ(
      i / 3,
      rest[i] + elbow.x * weight,
      rest[i + 1] + elbow.y * weight,
      rest[i + 2] + elbow.z * weight,
    )
  }
  sleeve.needsUpdate = true
}
