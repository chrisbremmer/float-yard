import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { Target, trace } from '../src/range.ts'
function setup() {
  const world = new T.Group()
  const target = new Target(1)
  target.update(0.5, true)
  const eye = new T.Vector3(0, 7.6, 0)
  const aim = (x, y, z) => {
    const direction = new T.Vector3(x, y, z).sub(eye).normalize()
    return trace(world, [target], new T.Raycaster(eye, direction)).victim?.part
  }
  return { target, world, aim }
}
test('triangle region follows animated head and is blocked by solid cover', () => {
  const { world, aim } = setup()
  assert.equal(aim(1.49, 4.92, -20.04), 'head')
  assert.equal(aim(1.43, 4.49, -20.2), 'body')
  const wall = new T.Mesh(new T.BoxGeometry(5, 10, 1), new T.MeshBasicMaterial())
  wall.position.set(0, 5, -10)
  world.add(wall)
  world.updateMatrixWorld()
  assert.equal(aim(1.49, 4.92, -20.04), undefined)
})
test('dead targets leave the hit test and re-enter with full health', () => {
  const { target, aim } = setup()
  target.hp = 0
  target.fall = 0.5
  target.update(0.6, true)
  assert.equal(aim(1.49, 4.92, -20.04), undefined)
  target.update(1, true)
  assert.equal(target.mesh.visible, false)
  target.update(2.3, true)
  assert.equal(target.hp, 100)
  assert.equal(aim(1.49, 4.92, -20.04), 'head')
  target.update(3, false)
  assert.equal(aim(1.49, 4.92, -20.04), undefined)
})
test('four torso hits across fixed steps cause one fall, then a fresh target', () => {
  const { target } = setup()
  for (let life = 0; life < 2; life++) {
    for (let i = 0; i < 4; i++) {
      const t = life * 3 + 1 + (i * 14) / 120
      target.update(t, true)
      assert.equal(target.hit('body', t), i === 3)
      target.update(t + 1 / 120, true)
      assert.equal(target.hp, Math.max(0, 100 - 27 * (i + 1)))
    }
    assert.equal(target.hit('limb', life * 3 + 1.4), false)
    target.update(life * 3 + 2, true)
    assert.equal(target.mesh.visible, false)
    target.update(life * 3 + 3.2, true)
    assert.equal(target.hp, 100)
  }
})
