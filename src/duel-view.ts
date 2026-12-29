import * as T from 'three'
import type { YardAudio } from './audio'
import { createAvatar } from './avatar'
import { cast } from './ballistics'
import type { effects } from './effects'
import type { DuelEvent, Rival, Session } from './protocol'
import type { Shot } from './rifle'

// One opponent model for the life of the page, however many duels you play.
const avatar = createAvatar()

type Listener = { x: number; z: number; yaw: number }

// Turns a Session into things you can see and hear. Holds no game rules.
export class DuelView {
  readonly avatar = avatar
  readonly feed: string[] = []
  rival: Rival | null = null
  lastHit = -100
  lastHurt = -100
  hurtAngle = 0
  notice = ''
  until = -1
  deadAt = -100
  // Hits shown the instant they were fired, waiting for the host to agree.
  private predicted: number[] = []
  readonly tally = { predicted: 0, agreed: 0, late: 0, spent: 0, refused: 0 }
  private beeped = 0
  private phase = ''
  private feedAt = -100
  private rivalShotAt = -100
  private readonly muzzle = new T.Vector3()
  private readonly end = new T.Vector3()
  private readonly ray = new T.Raycaster()
  private readonly session: Session
  private readonly audio: YardAudio
  private readonly world: T.Group
  private readonly fx: ReturnType<typeof effects>
  private time = 0

  constructor(session: Session, scene: T.Scene, world: T.Group, fx: ReturnType<typeof effects>, audio: YardAudio) {
    this.session = session
    this.audio = audio
    this.world = world
    this.fx = fx
    scene.add(this.avatar.group)
    this.avatar.group.visible = false
    this.avatar.reset()
    session.onEvent = (event) => this.event(event)
    session.onCue = (cue) => audio.play(cue)
  }

  dispose() {
    this.avatar.group.removeFromParent()
  }

  private get ear(): Listener {
    return this.session.player
  }
  get dead() {
    return this.session.hp[this.session.seat] <= 0 && this.session.phase !== 'waiting'
  }
  // The radar only gives away someone who has just made a noise.
  get onRadar() {
    return this.rival && !this.rival.dead && this.time - this.rivalShotAt < 0.6 ? this.rival : null
  }

  update(time: number, dt: number) {
    const s = this.session
    this.time = time
    this.rival = s.rival()
    this.avatar.group.visible = !!this.rival
    if (this.rival) this.avatar.update(this.rival, dt, time)
    // A prediction the host never confirmed was wrong. Forget it.
    while (this.predicted.length && time - this.predicted[0] > 1.5) {
      this.predicted.shift()
      if (s.phase === 'live') this.tally.refused++
      else this.tally.spent++
    }
    if (time - this.feedAt > 4 && this.feed.length) {
      this.feed.shift()
      this.feedAt = time
    }
    if (this.phase !== s.phase) {
      if (s.phase === 'live' && this.phase === 'countdown') this.audio.play('go')
      if (s.phase === 'countdown') {
        this.beeped = 9
        this.tally.spent += this.predicted.length
        this.predicted.length = 0
        this.avatar.reset()
        this.fx.reset()
      }
      if (s.phase === 'over') {
        const won = s.score[s.seat] > s.score[1 - s.seat]
        this.audio.play(won ? 'win' : 'lose')
      }
      this.phase = s.phase
    }
    const count = Math.ceil(s.remaining)
    if (s.phase === 'countdown' && count > 0 && count < this.beeped) {
      this.beeped = count
      this.audio.play('beep')
    }
  }

  // My own trigger. Same hit test and same pose the host will rewind to.
  shot(shot: Shot, time: number) {
    const { player, gun } = this.session
    const hit = cast(player, gun, shot, this.rival && !this.rival.dead ? this.rival : null)
    this.fx.fire(time)
    this.audio.play('shot')
    if (hit.part && hit.point && this.session.phase === 'live') {
      this.fx.flesh(time, this.end.set(hit.point.x, hit.point.y, hit.point.z))
      this.avatar.hurt(hit.point.x - player.x, hit.point.z - player.z, hit.part === 'head')
      // The host has no wait: the verdict already came with the shot.
      if (this.session.seat === 1) {
        this.lastHit = time
        this.tally.predicted++
        this.predicted.push(time)
        this.audio.play(hit.part === 'head' ? 'head' : 'hit')
      }
    }
    return hit
  }

  private event(e: DuelEvent) {
    const s = this.session
    if (e.seat === s.seat) this.mine(e)
    else this.theirs(e)
    if (e.type === 'kill') {
      const won = e.seat === s.seat
      // Still unanswered: fired while the news of this kill was on its way. When
      // I am the one who died, a last hit may yet count, so keep waiting.
      if (won) {
        this.tally.spent += this.predicted.length
        this.predicted.length = 0
        this.recoil(!!e.head)
      }
      this.feed.push((won ? 'YOU|RIVAL' : 'RIVAL|YOU') + (e.head ? '|head' : ''))
      if (this.feed.length > 4) this.feed.shift()
      this.feedAt = this.time
      if (won) this.audio.play('kill')
      else this.deadAt = this.time
    }
    if (e.type === 'point') {
      this.notice = e.draw ? 'Trade. Point replayed' : e.seat === s.seat ? 'Your point' : "Rival's point"
      this.until = this.time + 1.6
    }
  }
  // Knock them away from me. How they fall depends on the last hit.
  private recoil(head = false) {
    if (this.rival) this.avatar.hurt(this.rival.x - this.ear.x, this.rival.z - this.ear.z, head)
  }
  private mine(e: DuelEvent) {
    if (e.type !== 'hit') return
    if (this.session.seat === 1 && this.predicted.shift() !== undefined) {
      this.tally.agreed++
      return
    }
    this.tally.late++
    if (this.session.seat === 1) this.recoil(e.head)
    this.lastHit = this.time
    this.audio.play(e.head ? 'head' : 'hit')
  }
  private theirs(e: DuelEvent) {
    const at = this.rival ?? this.ear
    switch (e.type) {
      case 'shot': {
        this.rivalShotAt = this.time
        this.audio.playAt('shot', this.ear, at)
        if (e.x === undefined || e.y === undefined || e.z === undefined) break
        this.avatar.muzzle(this.muzzle)
        this.end.set(e.x, e.y, e.z)
        const direction = this.end.clone().sub(this.muzzle)
        const length = direction.length()
        this.ray.set(this.muzzle, direction.normalize())
        this.ray.far = length + 0.15
        const surface = this.ray.intersectObject(this.world, true)[0]
        const wall = surface && Math.abs(surface.distance - length) < 0.15
        const normal = wall ? surface.face!.normal.clone().transformDirection(surface.object.matrixWorld) : undefined
        this.fx.rivalShot(this.time, this.muzzle, this.end, normal)
        if (normal) this.audio.playAt('impact', this.ear, this.end, 0.6)
        break
      }
      case 'hit':
        this.lastHurt = this.time
        this.hurtAngle = Math.atan2(at.x - this.ear.x, -(at.z - this.ear.z)) + this.ear.yaw
        this.audio.play(e.head ? 'hurthead' : 'hurt')
        break
      case 'jump':
      case 'land':
        this.audio.playAt(e.type, this.ear, at)
        break
      case 'step':
        this.audio.playAt((this.rival?.y ?? 0) < 0.02 ? 'sand' : 'step', this.ear, at)
        break
      case 'reload':
        this.audio.playAt('pull', this.ear, at, 0.7)
        break
    }
  }
}
