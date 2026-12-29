// Scripted player for live tests, injected by scripts/rig.mjs. It plays through
// the same key and mouse events a person makes, and only reads game state.
{
  const box = document.createElement('pre')
  box.style.cssText = 'position:fixed;right:8px;top:90px;margin:0;padding:6px;background:#000c;color:#fff;font:12px monospace;z-index:9;pointer-events:none'
  document.body.append(box)
  const q = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] : 0)
  const view = document.querySelector('#view')
  const down = new Set()
  const key = (code, on) => {
    if (down.has(code) === on) return
    on ? down.add(code) : down.delete(code)
    window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, bubbles: true }))
  }
  const s = { frames: [], pings: [], rates: [], jumps: 0, moved: 0, maxCorrection: 0, stalls: 0, kills: 0, deaths: 0, matches: 0, draws: 0 }
  let last = 0, before = null, side = 'KeyA', turn = 0, readyAt = 0, tapAt = 0, link = '', phase = '', epochHp = 100
  const release = () => [...down].forEach((c) => key(c, false))
  function frame(now) {
    requestAnimationFrame(frame)
    const dt = now - last
    last = now
    const { session, duel } = window.yard()
    if (!session || dt > 1000) return release()
    s.frames.push(dt)
    if (session.ping) s.pings.push(session.ping)
    if (session.link === 'up') s.rates.push(session.rate)
    if (session.link === 'stalled' && link !== 'stalled') s.stalls++
    link = session.link
    const c = session.correction
    s.maxCorrection = Math.max(s.maxCorrection, Math.hypot(c.x, c.y, c.z))
    if (session.phase !== phase) {
      if (session.phase === 'over') s.matches++
      phase = session.phase
      before = null
    }
    const me = session.player, r = duel.rival
    if (r && !r.dead && phase === 'live') {
      if (before) {
        // Faster than anyone can move means it was drawn as a jump.
        const far = Math.hypot(r.x - before.x, r.z - before.z)
        if (far > 0.0005) s.moved++
        if (far > (7.5 * dt) / 1000 * 1.6 + 0.05) s.jumps++
      }
      before = { x: r.x, z: r.z }
    } else before = null
    if ((phase === 'waiting' || phase === 'over') && link === 'up' && now > readyAt) {
      readyAt = now + 3000
      setTimeout(() => document.querySelector('#ready')?.click(), 600)
    }
    if (phase !== 'live' || !r || r.dead || session.hp[session.seat] <= 0) release()
    else {
      if (now > turn) {
        turn = now + 350 + Math.random() * 900
        key(side, false)
        side = side === 'KeyA' ? 'KeyD' : 'KeyA'
        key(side, true)
        key('Space', Math.random() < 0.35)
        key('KeyC', Math.random() < 0.2)
        key('KeyW', Math.random() < 0.3)
      }
      const dx = r.x - me.x, dz = r.z - me.z, dy = r.y + r.eye * 0.8 - me.y - me.eye
      let yaw = Math.atan2(-dx, -dz) - me.yaw - session.gun.yaw * 0.7
      yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw))
      const pitch = Math.atan2(dy, Math.hypot(dx, dz)) - me.pitch - session.gun.pitch * 0.7
      const wobble = Math.sin(now / 310) * 0.02
      document.dispatchEvent(new MouseEvent('mousemove', {
        movementX: -(yaw * 0.22 + wobble * 0.1) / 0.002, movementY: -(pitch * 0.22) / 0.002, buttons: 1 }))
      if (session.gun.ammo === 0) key('KeyR', true), setTimeout(() => key('KeyR', false), 60)
      else if (now > tapAt && Math.abs(yaw) < 0.06) {
        tapAt = now + 260 + Math.random() * 200
        key('KeyF', true)
        setTimeout(() => key('KeyF', false), 40 + Math.random() * 170)
      }
    }
    if (s.frames.length % 30 === 0) {
      const t = duel.tally
      box.textContent = [
        (session.seat ? 'GUEST ' : 'HOST ') + phase + ' ' + link + ' ' + session.score.join(':') + ' hp ' + session.hp.join('/'),
        'matches ' + s.matches + '  stalls ' + s.stalls,
        'ping p50 ' + q(s.pings, 0.5) + ' p95 ' + q(s.pings, 0.95) + '  rate p50 ' + q(s.rates, 0.5).toFixed(1),
        'rival drawn ' + Math.round(session.delay) + ' ms behind',
        'hits predicted ' + t.predicted + ' agreed ' + t.agreed + ' late ' + t.late + ' after-kill ' + t.spent + ' refused ' + t.refused,
        'rival jumps ' + s.jumps + ' / ' + s.moved + ' frames',
        'max correction ' + (s.maxCorrection * 100).toFixed(1) + ' cm',
        'packet ' + session.stats.bytes + ' max ' + session.stats.maxBytes + ' B',
        'frame p50 ' + q(s.frames.slice(-2000), 0.5).toFixed(1) + ' p95 ' + q(s.frames.slice(-2000), 0.95).toFixed(1) + ' ms',
      ].join('\n')
    }
  }
  requestAnimationFrame(frame)
}
