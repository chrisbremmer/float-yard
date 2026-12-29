import type { Session } from './protocol.ts'

export type Yard = { code: string; gravity: number; players: number; mine: boolean; differs?: true }
export type LobbyState = {
  online: 'connecting' | 'yes' | 'no'
  note: string
  yards: Yard[]
  session: Session | null
  captured: boolean
}
type Handlers = {
  host(gravity: number): void
  join(code: string): void
  ready(): void
  leave(): void
}

export const spaced = (code: string) => code.replace(/^(\d{3})(\d{3})$/, '$1 $2')
export const digits = (text: string) => text.replace(/\D/g, '').slice(0, 6)

// What the panel remembers of a session: who won each point, and whether a
// rival has been and gone. An incomplete record, after a refresh, stays empty.
export const blank = () => ({ of: null as Session | null, run: '', met: false, left: false })
export function follow(past: ReturnType<typeof blank>, s: Session | null) {
  if (past.of !== s) Object.assign(past, blank(), { of: s })
  if (!s) return
  if (s.link === 'up') past.met = true
  past.left = past.met && s.link === 'waiting'
  const mine = s.score[s.seat],
    total = mine + s.score[1 - s.seat]
  if (total === past.run.length) return
  const wins = past.run.split('W').length - 1
  if (total === past.run.length + 1 && (mine === wins || mine === wins + 1)) past.run += mine > wins ? 'W' : 'L'
  else past.run = ''
}

// Everything the panel says, worked out without a page. '' hides a line.
export function describe(s: LobbyState, past = blank()) {
  const game = s.session
  const view = {
    phase: game ? game.phase : 'range',
    title: 'TWO-PLAYER DUELS',
    code: '',
    seats: '',
    line: s.note,
    warn: false,
    browse: false,
    empty: '',
    ready: '',
    canReady: false,
    leave: '',
  }
  if (!game) {
    if (s.online === 'yes') {
      view.browse = true
      if (!s.yards.length) view.empty = 'No open yards. Host one.'
    } else if (s.online === 'connecting') view.line ||= 'Looking for open yards…'
    else view.line ||= 'No online play in this view. The range works as usual.'
    return view
  }
  const { seat, link, phase, score, ready } = game
  view.leave = 'LEAVE'
  view.line = game.message
  view.title = seat ? 'THEIR YARD' : 'YOUR YARD'
  const mine = score[seat],
    theirs = score[1 - seat]
  const tally = `YOU ${mine} : ${theirs} RIVAL`
  if (link === 'closed') {
    view.title = phase === 'waiting' ? 'NOT CONNECTED' : 'DISCONNECTED'
    if (mine + theirs) view.seats = tally
    view.line ||= 'The connection closed.'
    view.warn = true
    view.leave = 'BACK TO DUELS'
    return view
  }
  // Mid-match and on the result screen nobody needs to read it out.
  if (link === 'joining' || link === 'waiting' || phase === 'waiting' || phase === 'paused')
    view.code = spaced(game.code)
  if (link === 'joining') {
    view.title = 'JOINING'
    view.line ||= 'Looking for the host…'
    view.leave = 'CANCEL'
    return view
  }
  if (link === 'stalled') {
    view.warn = true
    view.line ||= 'Connection problem. Waiting for updates…'
  }
  const status = (i: number) => (ready[i] ? 'READY' : 'not ready')
  const seats = `YOU    ${status(seat)}\nRIVAL  ${link === 'waiting' ? 'empty seat' : status(1 - seat)}`
  if (phase === 'waiting' || link === 'waiting') {
    view.seats = seats
    if (mine + theirs) view.seats += '\n' + tally
    view.ready = link === 'waiting' ? 'NO RIVAL YET' : ready[seat] ? "YOU'RE READY" : 'READY'
    view.canReady = !ready[seat] && link === 'up'
    if (link === 'waiting')
      view.line ||= past.left
        ? 'Your rival left. The yard is open again with the same code.'
        : 'Your friend opens this same page and picks your yard, or types the code.'
    else
      view.line ||= ready[seat]
        ? 'Starts when your rival is ready. Esc frees the mouse.'
        : ready[1 - seat]
          ? 'Your rival is waiting. Press READY to start.'
          : 'First to five. Starts when you are both ready.'
  } else if (phase === 'over') {
    view.title = mine > theirs ? 'YOU WIN' : 'YOU LOSE'
    view.seats = tally
    if (past.run) view.seats += '\nPoints ' + [...past.run].join(' ')
    if (ready[seat]) view.line ||= 'Starts when your rival agrees. Esc frees the mouse.'
    else if (ready[1 - seat]) view.line ||= 'Your rival wants a rematch.'
    view.ready = ready[seat] ? 'REMATCH ASKED' : 'REMATCH'
    view.canReady = !ready[seat] && link === 'up'
  } else {
    view.title = phase === 'paused' ? 'PAUSED' : 'MATCH ON'
    view.seats = tally
    view.leave = 'LEAVE MATCH'
    if (phase === 'paused') view.line ||= game.rivalAway ? 'Your rival switched away. Waiting…' : 'Waiting…'
    else view.line ||= 'Still running! Click the game to play. H shows the controls.'
  }
  return view
}

const gravities = [400, 700, 800]

export function createLobby(on: Handlers) {
  function el<K extends keyof HTMLElementTagNameMap>(tag: K, id = '', text = '', type = '') {
    const e = document.createElement(tag)
    if (id) e.id = id
    if (text) e.textContent = text
    if (type) e.className = type
    return e
  }
  function button(id: string, text: string, act: () => void, type = '') {
    const b = el('button', id, text, type)
    b.type = 'button'
    // A mouse click must not leave focus here, or Space would press it again
    // instead of jumping. Keyboard clicks report no detail and keep focus.
    b.addEventListener('click', (e) => {
      if (e.detail) b.blur()
      act()
    })
    return b
  }
  const root = el('section', 'lobby')
  root.setAttribute('aria-label', 'Duels')
  root.tabIndex = -1
  const title = el('h2')
  const code = el('p', 'code')
  const seats = el('p', 'seats')
  const line = el('p', 'line')
  line.setAttribute('role', 'status')

  const browse = el('div')
  let gravity = 400
  const host = button('host', 'HOST DUEL', () => on.host(gravity), 'main')
  const pull = button('gravity', 'GRAVITY 400', () => {
    gravity = gravities[(gravities.indexOf(gravity) + 1) % gravities.length]
    pull.textContent = 'GRAVITY ' + gravity
  })
  pull.title = 'Change gravity for the yard you host'
  const hostRow = el('div', '', '', 'row')
  hostRow.append(host, pull)
  const empty = el('p')
  const yards = el('div', 'yards')
  const form = el('form', '', '', 'row')
  const room = el('input', 'room')
  room.placeholder = 'CODE'
  room.inputMode = 'numeric'
  room.autocomplete = 'off'
  room.setAttribute('aria-label', 'Six-digit yard code')
  const join = el('button', 'join', 'JOIN DUEL')
  join.type = 'submit'
  join.disabled = true
  room.addEventListener('input', () => {
    // Pasted codes may carry the space we display.
    const clean = digits(room.value)
    if (clean !== room.value) room.value = clean
    join.disabled = clean.length !== 6
  })
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    if (room.value.length !== 6) return
    room.blur()
    join.blur()
    on.join(room.value)
  })
  form.append(room, join)
  browse.append(hostRow, empty, yards, form)

  const actions = el('div', '', '', 'row')
  const ready = button('ready', 'READY', () => on.ready(), 'main')
  const leave = button('leave', 'LEAVE', () => on.leave())
  actions.append(ready, leave)
  root.append(title, code, seats, line, browse, actions)
  document.body.append(root)

  // The game listens on window and swallows Space, W and Backspace. Keep what
  // a focused control needs, and let everything else (and every keyup) through.
  root.addEventListener('keydown', (e) => {
    if (e.target === room) {
      if (e.code === 'Escape') room.blur()
      e.stopPropagation()
    } else if (e.target !== root && ['Space', 'Enter', 'NumpadEnter', 'Tab'].includes(e.code)) e.stopPropagation()
  })

  const rows = new Map<string, { row: HTMLButtonElement; name: HTMLElement; info: HTMLElement }>()
  function list(open: Yard[]) {
    for (const [id, { row }] of rows)
      if (!open.some((y) => y.code === id)) {
        row.remove()
        rows.delete(id)
      }
    for (const y of open) {
      let r = rows.get(y.code)
      if (!r) {
        const row = button('', '', () => on.join(y.code))
        r = { row, name: el('span'), info: el('span') }
        row.append(r.name, r.info)
        yards.append(row)
        rows.set(y.code, r)
      }
      const full = y.players >= 2
      r.name.textContent = spaced(y.code) + (y.mine ? ' yours' : '')
      // Still clickable: joining explains what to do about the versions.
      r.info.textContent = y.differs ? 'other version' : `grav ${y.gravity}  ${full ? 'FULL' : 'JOIN'}`
      r.row.disabled = full
      r.row.setAttribute(
        'aria-label',
        `Join yard ${y.code}, gravity ${y.gravity}, ${y.differs ? 'different version' : full ? 'full' : y.players + ' of 2 players'}`,
      )
    }
  }

  const put = (e: HTMLElement, text: string) => {
    e.textContent = text
    e.hidden = !text
  }
  const past = blank()
  let last = '',
    lastYards = '',
    wasBrowsing = false
  function show(state: LobbyState) {
    follow(past, state.session)
    const v = describe(state, past)
    const key = JSON.stringify([v, state.captured])
    if (key !== last) {
      last = key
      document.body.dataset.phase = v.phase
      const focused = root.contains(document.activeElement)
      root.hidden = state.captured
      put(title, v.title)
      put(code, v.code)
      put(seats, v.seats)
      put(line, v.line)
      line.className = v.warn ? 'warn' : ''
      put(empty, v.empty)
      browse.hidden = !v.browse
      put(ready, v.ready)
      ready.disabled = !v.canReady
      put(leave, v.leave)
      actions.hidden = !v.leave
      if (v.browse && !wasBrowsing) {
        room.value = ''
        join.disabled = true
      }
      wasBrowsing = v.browse
      // A keyboard user whose button just went away carries on from here.
      if (focused && !root.hidden && !(document.activeElement as HTMLElement)?.checkVisibility()) root.focus()
    }
    const open = JSON.stringify(state.yards)
    if (open !== lastYards) {
      lastYards = open
      list(state.yards)
    }
  }
  return { show }
}
