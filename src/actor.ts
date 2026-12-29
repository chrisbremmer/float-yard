import * as THREE from 'three'

// A small articulated model. Coordinates are in metres, right hand on +Z.
// Each moving part batches its clothing and equipment into one draw.
type Point = [number, number, number]
type Ring = [height: number, depth: number, width: number, forward?: number, tone?: number]
const vec = (a: Point) => new THREE.Vector3(...a)
const up = new THREE.Vector3(0, 1, 0)

function clothGrain() {
  let seed = 710
  const rand = () => (seed = Math.imul(16807, seed) >>> 0) / 4294967296
  const pixels = new Uint8Array(64 * 64 * 4)
  for (let i = 0; i < pixels.length; i += 4) {
    const grain = rand()
    const x = (i / 4) % 64,
      y = Math.floor(i / 256)
    const weave = 12 * Math.sin(x * 0.58 + y * 0.42) + 8 * Math.cos(y * 0.98 - x * 0.32)
    const c = Math.min(255, 162 + 105 * grain + weave)
    pixels.set([c, c, c, 255], i)
  }
  const map = new THREE.DataTexture(pixels, 64, 64)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.generateMipmaps = true
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipMapLinearFilter
  map.needsUpdate = true
  return map
}

const navy = 0x303046,
  deep = 0x242433,
  canvas = 0x282623,
  seam = 0x171618
const hair = 0x231d19,
  skin = 0x9c6841,
  iron = 0x292726

class Part {
  positions: number[] = []
  colors: number[] = []
  uv: number[] = []
  // Bake coarse facet shading into the model. No moving point lights or
  // shadows needed for the distant figure.
  triangle(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: number, tones = [1, 1, 1]) {
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
    const base = new THREE.Color(color)
    const light =
      Math.max(0.24, 0.81 + 0.68 * normal.y - 0.24 * normal.x + 0.12 * normal.z) +
      0.46 * Math.pow(Math.max(0, normal.y * 0.7 + normal.z * 0.7), 7)
    ;[a, b, c].forEach((p, i) => {
      this.positions.push(p.x, p.y, p.z)
      const shade = tones[i] * light
      this.colors.push(base.r * shade, base.g * shade, base.b * shade)
      this.uv.push((p.x + 0.68 * p.z) * 1.8, (p.y - 0.52 * p.z) * 1.8)
    })
  }

  // Cross-section loft. Use a separate radius on each axis, and vary the
  // centre and darkness of each ring to describe seams and cloth folds.
  profile(at: Point, color: number, rings: Ring[], n = 9, orient?: THREE.Quaternion) {
    const origin = vec(at)
    const rows = rings.map(([h, d, w, x = 0]) =>
      Array.from({ length: n }, (_, i) => {
        const angle = ((i + 0.5) * Math.PI * 2) / n
        const v = new THREE.Vector3(x + d * Math.cos(angle), h, w * Math.sin(angle))
        if (orient) v.applyQuaternion(orient)
        return v.add(origin)
      }),
    )
    for (let j = 1; j < rows.length; j++) {
      const a = rows[j - 1],
        b = rows[j]
      const l = rings[j - 1][4] ?? 1,
        h = rings[j][4] ?? 1
      for (let i = 0; i < n; i++) {
        const k = (i + 1) % n
        this.triangle(a[i], b[i], a[k], color, [l, h, l])
        this.triangle(b[i], b[k], a[k], color, [h, h, l])
      }
    }
    const first = rows[0],
      last = rows[rows.length - 1]
    for (let i = 1; i < n - 1; i++) {
      this.triangle(first[0], first[i], first[i + 1], color)
      this.triangle(last[0], last[i + 1], last[i], color)
    }
  }
  box(at: Point, dims: Point, color: number, tilt = 0) {
    const g = new THREE.BoxGeometry(...dims).toNonIndexed()
    g.rotateZ(tilt).translate(...at)
    const point = (i: number) => new THREE.Vector3().fromBufferAttribute(g.attributes.position, i)
    for (let i = 0; i < 36; i += 3) this.triangle(point(i), point(i + 1), point(i + 2), color)
    g.dispose()
  }
  segment(from: Point, to: Point, r: number, color: number, n = 7) {
    const axis = vec(to).sub(vec(from))
    const h = axis.length()
    this.profile(
      from,
      color,
      [
        [0, r * 0.74, r * 0.74],
        [h * 0.2, r, r],
        [h * 0.8, r, r],
        [h, r * 0.8, r * 0.8],
      ],
      n,
      new THREE.Quaternion().setFromUnitVectors(up, axis.normalize()),
    )
  }
  // Copy a run of whole triangles, so the same model can be cut at its joints.
  slice(from: number, to = this.positions.length / 9) {
    const part = new Part()
    part.positions = this.positions.slice(from * 9, to * 9)
    part.colors = this.colors.slice(from * 9, to * 9)
    part.uv = this.uv.slice(from * 6, to * 6)
    return part
  }
  build(material: THREE.Material) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    return new THREE.Mesh(geo, material)
  }
}

function upperBody() {
  const p = new Part()
  // Centre of hips is the local origin. The shoulder leans into the stock.
  p.profile([0, 0, 0], navy, [
    [-0.123, 0.07, 0.146],
    [-0.07, 0.129, 0.166],
    [0.046, 0.137, 0.161, 0.018],
    [0.15, 0.114, 0.15, 0.04, 0.54],
    [0.31, 0.13, 0.2, 0.09],
    [0.43, 0.126, 0.211, 0.136],
    [0.49, 0.07, 0.131, 0.163],
  ])
  p.profile(
    [0, 0, 0],
    seam,
    [
      [0.087, 0.147, 0.174, 0.035],
      [0.137, 0.15, 0.183, 0.055],
      [0.324, 0.166, 0.216, 0.108],
      [0.419, 0.148, 0.207, 0.13],
      [0.47, 0.111, 0.164, 0.144],
    ],
    10,
  )
  for (const s of [-1, 1]) {
    p.box([0.122, 0.348, s * 0.196], [0.168, 0.144, 0.035], canvas, -0.3)
    p.box([0.168, 0.358, s * 0.216], [0.033, 0.178, 0.016], 0x3a3530, -0.28)
    p.box([0.16, 0.309, s * 0.223], [0.055, 0.03, 0.016], seam, -0.28)
    p.box([0.2, 0.405, s * 0.163], [0.105, 0.153, 0.056], iron, -0.31)
    for (let i = 0; i < 3; i++) {
      const x = 0.09 * i - 0.029
      p.box([x, 0.21 - 0.029 * i, s * 0.184], [0.08, 0.135, 0.054], canvas, -0.23)
      p.box([x, 0.191 - 0.029 * i, s * 0.212], [0.021, 0.034, 0.006], 0x151518, -0.2)
      p.box([x + 0.011, 0.253 - 0.029 * i, s * 0.19], [0.081, 0.043, 0.062], 0x332f2a, -0.23)
    }
    p.box([0.213, 0.173, s * 0.069], [0.076, 0.153, 0.115], canvas, -0.24)
    p.box([0.223, 0.213, s * 0.069], [0.08, 0.06, 0.12], 0x302e29, -0.24)
  }
  p.box([-0.039, 0.317, 0], [0.064, 0.2, 0.27], canvas, -0.26)

  const headStart = p.positions.length / 9
  // Jaw, nose, ears and the brim of a dark patrol cap.
  p.segment([0.177, 0.454, 0], [0.24, 0.571, 0], 0.079, 0x70462f)
  p.profile(
    [0.261, 0.49, 0],
    skin,
    [
      [0, 0.063, 0.051, 0.034, 0.28],
      [0.044, 0.093, 0.085, 0.014, 0.54],
      [0.065, 0.099, 0.09, 0.01, 1.12],
      [0.105, 0.108, 0.09, 0, 0.82],
      [0.175, 0.099, 0.092],
      [0.207, 0.064, 0.053],
    ],
    10,
  )
  p.profile(
    [0.366, 0.55, 0],
    skin,
    [
      [0, 0.019, 0.018],
      [0.021, 0.026, 0.017],
      [0.062, 0.005, 0.009, -0.02],
    ],
    6,
  )
  p.box([0.359, 0.538, 0], [0.01, 0.006, 0.059], 0x512f22)
  p.profile([0.216, 0.56, 0], hair, [
    [0, 0.065, 0.081],
    [0.103, 0.088, 0.095],
  ])
  for (const s of [-1, 1]) {
    p.segment([0.24, 0.557, s * 0.09], [0.237, 0.605, s * 0.093], 0.025, skin)
    p.box([0.347, 0.603, s * 0.051], [0.016, 0.012, 0.033], 0x150e0c)
    p.box([0.341, 0.617, s * 0.052], [0.032, 0.013, 0.055], hair, -0.27)
    p.box([0.266, 0.611, s * 0.088], [0.02, 0.073, 0.011], hair)
  }
  p.profile(
    [0.257, 0.62, 0],
    0x19191e,
    [
      [0, 0.128, 0.11, 0, 0.55],
      [0.019, 0.131, 0.118],
      [0.034, 0.119, 0.111, 0, 0.76],
      [0.081, 0.116, 0.11, -0.01],
      [0.104, 0.077, 0.07, -0.023],
      [0.111, 0.037, 0.04, -0.022],
    ],
    10,
  )
  p.box([0.345, 0.63, 0], [0.093, 0.018, 0.163], seam, -0.1)

  const headEnd = p.positions.length / 9
  // Far arm, near arm and fingerless gloves.
  let nearArm = headEnd
  for (const s of [-1, 1]) {
    if (s === 1) nearArm = p.positions.length / 9
    const shoulder: Point = [0.121, 0.422, s * 0.189]
    const elbow: Point = s === 1 ? [0.272, 0.341, 0.255] : [0.41, 0.297, -0.142]
    const wrist: Point = s === 1 ? [0.438, 0.42, 0.102] : [0.591, 0.407, 0.054]
    p.segment(shoulder, elbow, 0.089, s === 1 ? navy : deep)
    p.box([0.124, 0.42, s * 0.273], [0.064, 0.064, 0.009], deep, -0.39)
    p.box([0.125, 0.438, s * 0.281], [0.055, 0.011, 0.007], 0x525265, -0.39)
    p.profile(shoulder, navy, [
      [-0.091, 0.068, 0.05],
      [0.015, 0.102, 0.091],
      [0.084, 0.056, 0.061],
    ])
    p.segment(elbow, wrist, 0.067, s === 1 ? navy : deep)
    p.segment(elbow, [elbow[0] + 0.035, elbow[1] + 0.024, elbow[2]], 0.074, 0x2f2e42)
    const hand: Point = s === 1 ? [0.483, 0.431, 0.103] : [0.647, 0.442, 0.076]
    p.segment(wrist, hand, 0.048, 0x1e1b19)
    p.segment(hand, [hand[0] + 0.045, hand[1] + 0.015, hand[2]], 0.031, skin)
    for (let i = 0; i < 3; i++)
      p.box([hand[0] + 0.019 * i, 0.446, hand[2] + 0.029], [0.015, 0.029, 0.016], skin)
  }
  const rifleStart = p.positions.length / 9
  // Stock, receiver, magazine, front sight and barrel.
  p.box([0.307, 0.464, 0.09], [0.25, 0.064, 0.044], iron, 0.053)
  p.box([0.51, 0.477, 0.09], [0.217, 0.071, 0.056], iron)
  p.box([0.517, 0.493, 0.119], [0.137, 0.014, 0.007], 0x544d48)
  p.box([0.389, 0.509, 0.09], [0.018, 0.042, 0.017], iron)
  p.box([0.68, 0.47, 0.09], [0.18, 0.052, 0.05], 0x24231f)
  p.box([0.475, 0.524, 0.09], [0.071, 0.024, 0.021], seam)
  p.box([0.438, 0.418, 0.09], [0.043, 0.093, 0.033], seam, 0.24)
  const magazine = p.positions.length / 9
  p.box([0.561, 0.404, 0.09], [0.066, 0.117, 0.042], seam, 0.23)
  p.box([0.8, 0.476, 0.09], [0.298, 0.021, 0.02], seam)
  p.box([0.754, 0.494, 0.09], [0.016, 0.057, 0.015], iron)
  p.box([0.933, 0.476, 0.09], [0.047, 0.028, 0.028], seam)
  return {p,headStart,headEnd,nearArm,rifleStart,magazine}
}

function legPieces(side: number) {
  const thigh = new Part(),
    shin = new Part(),
    boot = new Part()
  // Leg pieces run from 0 to 1 along local Y and are posed joint-to-joint.
  thigh.profile(
    [0, 0, 0],
    side === 1 ? navy : deep,
    [
      [-0.11, 0.094, 0.084],
      [0.09, 0.13, 0.109],
      [0.41, 0.116, 0.108],
      [0.6, 0.096, 0.097, 0, 0.61],
      [0.67, 0.105, 0.098],
      [0.84, 0.09, 0.087],
      [1.04, 0.095, 0.089],
      [1.17, 0.049, 0.047],
    ],
    9,
  )
  thigh.box([0, 0.45, 0.09 * side], [0.15, 0.35, 0.05], 0x272638)
  thigh.box([0, 0.297, 0.11 * side], [0.155, 0.086, 0.032], navy)
  thigh.box([0, 0.34, 0.119 * side], [0.152, 0.015, 0.012], 0x191a28)
  thigh.box([0, 0.46, 0.115 * side], [0.012, 0.209, 0.009], 0x353449)
  thigh.profile(
    [0, 0, 0],
    deep,
    [
      [0.726, 0.103, 0.099],
      [0.763, 0.1, 0.097],
    ],
    9,
  )
  shin.profile([0, 0, 0], side === 1 ? navy : deep, [
    [-0.13, 0.05, 0.06],
    [0, 0.101, 0.094],
    [0.25, 0.084, 0.089],
    [0.3, 0.096, 0.096, 0, 0.6],
    [0.56, 0.085, 0.083],
    [0.61, 0.097, 0.086],
    [0.69, 0.081, 0.082, 0, 0.6],
  ])
  shin.profile([0, 0, 0], seam, [
    [0.58, 0.085, 0.081],
    [0.65, 0.088, 0.083],
    [0.716, 0.081, 0.077],
    [0.888, 0.069, 0.069],
    [1.06, 0.07, 0.071],
  ])
  for (let i = 0; i < 3; i++) shin.box([-0.073, 0.695 + 0.075 * i, 0], [0.019, 0.021, 0.081], canvas)
  boot.profile(
    [0, 0, 0],
    0x141315,
    [
      [-0.112, 0.154, 0.068, 0.055],
      [-0.087, 0.154, 0.068, 0.055],
      [-0.078, 0.153, 0.067, 0.055],
    ],
    10,
  )
  boot.profile(
    [0, 0, 0],
    0x211e1d,
    [
      [-0.086, 0.153, 0.067, 0.055],
      [-0.045, 0.153, 0.068, 0.055],
      [-0.028, 0.123, 0.067, 0.034],
      [0.031, 0.075, 0.065],
      [0.056, 0.072, 0.06],
    ],
    10,
  )
  return [thigh, shin, boot]
}

// The same soldier cut at the joints, for an opponent who aims and runs.
// Every piece keeps upperBody()'s coordinates: origin at the hips, facing +X.
export function jointedActor() {
  const m = new THREE.MeshBasicMaterial({ map: clothGrain(), vertexColors: true })
  const { p, headStart, headEnd, nearArm, rifleStart, magazine } = upperBody()
  const rifle = p.slice(rifleStart, magazine)
  const rest = p.slice(magazine + 12)
  rifle.positions.push(...rest.positions)
  rifle.colors.push(...rest.colors)
  rifle.uv.push(...rest.uv)
  const [left, right] = [-1, 1].map((side) => {
    const [thigh, shin, boot] = legPieces(side).map((part) => part.build(m))
    return { side, thigh, shin, boot }
  })
  return {
    torso: p.slice(0, headStart).build(m),
    head: p.slice(headStart, headEnd).build(m),
    support: p.slice(headEnd, nearArm).build(m),
    grip: p.slice(nearArm, rifleStart).build(m),
    rifle: rifle.build(m),
    magazine: p.slice(magazine, magazine + 12).build(m),
    legs: [left, right],
  }
}

export function createActor() {
  const group = new THREE.Group()
  const m = new THREE.MeshBasicMaterial({ map: clothGrain(), vertexColors: true })
  const {p,headStart,headEnd,rifleStart} = upperBody()
  const torso = p.build(m)
  // Use the animated triangles themselves, ignoring the decorative rifle.
  function region(mesh:THREE.Object3D,face:number){
    if(mesh!==torso)return 'limb'
    if(face>=rifleStart)return 'ignore'
    return face>=headStart&&face<headEnd?'head':'body'
  }
  group.add(torso)
  const legs = [-1, 1].map((s) => {
    const [thigh, shin, boot] = legPieces(s).map((p) => p.build(m))
    group.add(thigh, shin, boot)
    return { s, thigh, shin, boot }
  })
  const direction = new THREE.Vector3()
  function link(mesh: THREE.Mesh, start: THREE.Vector3, end: THREE.Vector3) {
    direction.subVectors(end, start)
    mesh.position.copy(start)
    mesh.scale.y = direction.length()
    // Keep the pocket on the outside as each knee passes through vertical.
    direction.normalize()
    mesh.rotation.set(Math.asin(direction.z), 0, Math.atan2(-direction.x, direction.y), 'ZXY')
  }
  const hip = new THREE.Vector3(),
    knee = new THREE.Vector3(),
    ankle = new THREE.Vector3()
  function pose(t: number, tuck: number) {
    const k = THREE.MathUtils.clamp(tuck, 0, 1)
    const h = 1.034 - 0.522 * k
    torso.position.y = h + 0.004 * Math.sin(t * 3.4)
    torso.rotation.z = 0.079 * (1 - k) + 0.012 * Math.sin(t * 2.4)
    for (const { s, thigh, shin, boot } of legs) {
      hip.set(0, h, s * 0.095)
      ankle.set(-s * 0.162 * (1 - k) + k * (0.127 + s * 0.011), 0.112 + 0.073 * k, s * (0.154 - 0.045 * k))
      const length = hip.distanceTo(ankle)
      const bend = Math.sqrt(Math.max(0, 0.476 ** 2 - length ** 2 * 0.25))
      knee.lerpVectors(hip, ankle, 0.5)
      knee.x += (bend * (hip.y - ankle.y)) / length - (0.074 + s * 0.065) * k
      knee.y += (bend * (ankle.x - hip.x)) / length - 0.016 * k
      link(thigh, hip, knee)
      link(shin, knee, ankle)
      boot.position.copy(ankle)
      boot.rotation.set(0, -s * 0.116, -0.49 * k)
    }
  }
  pose(0, 1)
  return { group, pose, region }
}
