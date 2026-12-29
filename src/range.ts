import * as T from 'three'
import { createActor } from './actor.ts'

export class Target {
  actor = createActor()
  get mesh() {
    return this.actor.group
  }
  hp = 100
  fall = -100
  struck = -100
  readonly index: number
  constructor(index: number) {
    this.index = index
  }
  reset() {
    this.hp = 100
    this.fall = this.struck = -100
  }
  hit(part: string, time: number) {
    if (!this.hp) return false
    this.hp = Math.max(0, this.hp - (part === 'head' ? 100 : part === 'limb' ? 23 : 27))
    this.struck = time
    if (this.hp === 0) this.fall = time
    return this.hp === 0
  }
  update(time: number, practice: boolean) {
    const age = time - this.fall
    if (this.hp === 0 && age >= 1.65) this.hp = 100
    const moving = this.index === 0
    this.mesh.visible = (moving || practice) && (this.hp > 0 || age < 0.44)
    if (!this.mesh.visible) return
    const t = this.hp ? time : this.fall
    if (moving) {
      const phase = (t + 0.75) % 3,
        u = (phase % 1.5) / 1.5
      const across = phase >= 1.5 ? 1 - u : u
      const lift = 4 * u * (1 - u)
      this.mesh.position.set(-4.54 + 3.6 * across, 3.2 + 2.8 * lift, -5.4 - 5.8 * across)
      this.actor.pose(t, Math.min(1, lift * 1.35))
    } else {
      const [x, y, z] = [
        [1.43, 3.28, -20.3],
        [-5.75, 2.95, -31.45],
        [9.55, 2.95, -28.55],
      ][this.index - 1]
      this.mesh.position.set(x, y, z)
      this.actor.pose(t, 0)
    }
    this.mesh.rotation.set(0, moving ? 0 : -1.31, 0, 'YXZ')
    if (!this.hp) {
      this.mesh.rotation.z = Math.min(1.52, age * 5.3)
      this.mesh.position.y -= age * age * 6
    } else {
      const kick = (time - this.struck) / 0.18
      if (kick < 1) this.mesh.rotation.z = Math.sin(kick * Math.PI) * 0.082
    }
    this.mesh.updateMatrixWorld(true)
  }
}

export function trace(world: T.Group, targets: Target[], ray: T.Raycaster) {
  const surface = ray.intersectObject(world, true)[0]
  let closest = surface?.distance ?? Infinity
  let victim: { target: Target; part: string; point: T.Vector3 } | undefined
  for (const target of targets) {
    if (!target.mesh.visible || target.hp <= 0) continue
    for (const hit of ray.intersectObject(target.mesh, true)) {
      if (hit.distance >= closest) break
      const part = target.actor.region(hit.object, hit.faceIndex!)
      if (part === 'ignore') continue
      closest = hit.distance
      victim = { target, part, point: hit.point }
      break
    }
  }
  return { victim, surface }
}
