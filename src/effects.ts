import * as T from 'three'

// Small, reusable sprite atlas entries painted at startup.
function stamp(flame: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const c = canvas.getContext('2d')!
  c.translate(64, 64)
  const grad = c.createRadialGradient(0, 0, 1, 0, 0, 64)
  const stops = flame
    ? ['#ffffea', '#ffce53', '#ff71105c', '#ff531000']
    : ['#100b0a', '#261711', '#5a3827bc', '#fff0c300']
  stops.forEach((color, i) => grad.addColorStop([0, 0.19, 0.38, 1][i], color))
  c.fillStyle = grad
  c.fillRect(-64, -64, 128, 128)
  for (let i = 0; i < 14; i++) {
    c.rotate(2.4)
    c.fillStyle = flame ? '#ffdc79c0' : '#22191180'
    c.beginPath()
    c.moveTo(-5, 0)
    c.lineTo(0, 16 + ((i * 27) % 43))
    c.lineTo(6, 0)
    c.fill()
  }
  if (flame) {
    c.fillStyle = '#fffbd5'
    c.beginPath()
    c.arc(0, 0, 14, 0, Math.PI * 2)
    c.fill()
  }
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  return texture
}

export function effects(scene: T.Scene, gun: T.Group, arms: T.Scene) {
  const flash = new T.Sprite(
    new T.SpriteMaterial({ map: stamp(true), depthWrite: false, blending: T.AdditiveBlending }),
  )
  flash.position.set(0.141, -0.175, -1.27)
  gun.add(flash)
  const hole = new T.PlaneGeometry(0.16, 0.16)
  const ink = new T.MeshBasicMaterial({
    map: stamp(false),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  })
  const marks = Array.from({ length: 80 }, () => {
    const mark = new T.Mesh(hole, ink)
    scene.add(mark)
    return mark
  })
  // A rim, shoulder and hollow neck stay legible as the case tumbles.
  const profile = [
    [0, -17],
    [5.4, -17],
    [5.4, -15],
    [4.4, -15],
    [4.4, -14],
    [5.3, -14],
    [5, 10],
    [3.6, 13],
    [3.6, 17],
    [2.9, 17],
    [2.9, 12],
    [0, 12],
  ]
  const brass = new T.LatheGeometry(
    profile.map(([r, h]) => new T.Vector2(r / 1000, h / 1000)),
    9,
  )
  const colors = []
  for (let i = 0; i < brass.attributes.position.count; i++) {
    const j = i % profile.length
    const shade = [0.58, 0.95, 1, 0.19, 0.34, 0.88, 0.87, 1.3, 0.8, 1.4, 0.08, 0.04][j]
    const gleam = 1 + 0.49 * Math.cos((Math.floor(i / profile.length) * Math.PI * 4) / 9)
    const color = new T.Color(0xc69545).multiplyScalar(shade * gleam)
    colors.push(color.r, color.g, color.b)
  }
  brass.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  const gold = new T.MeshBasicMaterial({ vertexColors: true })
  const shells = Array.from({ length: 6 }, () => {
    const mesh = new T.Mesh(brass, gold)
    arms.add(mesh)
    return { mesh, born: -20 }
  })
  const chip = new T.BoxGeometry(0.025, 0.025, 0.025)
  const grit = new T.MeshBasicMaterial({ color: 0xf3d196 })
  const chips = Array.from({ length: 48 }, () => {
    const mesh = new T.Mesh(chip, grit)
    scene.add(mesh)
    return { mesh, origin: new T.Vector3(), v: new T.Vector3(), born: -20 }
  })
  let index = 0,
    particle = 0,
    count = 0,
    fired = -20
  function reset() {
    fired = -20
    flash.visible = false
    for (const p of [...shells, ...chips]) {
      p.born = -20
      p.mesh.visible = false
    }
    for (const mark of marks) mark.visible = false
  }
  reset()
  function fire(t: number) {
    fired = t
    flash.material.rotation = Math.random() * 6.28
    shells[count++ % shells.length].born = t
  }
  function impact(t: number, hit: T.Intersection) {
    const mark = marks[index++ % marks.length]
    const normal = hit.face!.normal.clone().transformDirection(hit.object.matrixWorld)
    mark.position.copy(hit.point).addScaledVector(normal, 0.004)
    mark.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), normal)
    mark.rotateZ(Math.random() * 6.28)
    mark.visible = true
    for (let i = 0; i < 9; i++) {
      const p = chips[particle++ % chips.length]
      p.born = t
      p.origin.copy(mark.position)
      p.v.randomDirection().multiplyScalar(1.8).addScaledVector(normal, 2.1)
    }
  }
  function draw(t: number) {
    const since = t - fired
    flash.visible = since < 0.052
    flash.scale.setScalar(0.24 * Math.max(0, 1 - since * 13))
    for (const { mesh, born } of shells) {
      const age = t - born
      mesh.visible = age < 0.4
      if (!mesh.visible) continue
      mesh.position.set(0.18 + age * 1.28, -0.12 + age * (1.44 - 6.6 * age), -0.49 + 0.2 * age)
      mesh.rotation.set(22 * age, 0.5 + 4 * age, 0.6 + 15 * age)
    }
    for (const { mesh, born, origin, v } of chips) {
      const age = t - born
      mesh.visible = age < 0.26
      if (!mesh.visible) continue
      mesh.position.copy(origin).addScaledVector(v, age)
      mesh.position.y -= 6 * age * age
      mesh.scale.setScalar(1 - age / 0.26)
      mesh.rotation.set(age * 8, age * 14, 0)
    }
  }
  return { reset, fire, impact, draw }
}
