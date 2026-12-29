import type { Session } from './protocol.ts'

export type Yard = { code: string; gravity: number; players: number; mine: boolean }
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

// Everything the panel says, worked out without a page. '' hides a line.
export function describe(s: LobbyState) {
  const game = s.session
  const view = {
    phase: game ? game.phase : 'range',
    title: 'DUELS',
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
  if (link === 'closed') {
    view.title = 'DISCONNECTED'
    view.line ||= 'The connection closed.'
    view.warn = true
    view.leave = 'BACK TO RANGE'
    return view
  }
  // Mid-match and on the result screen nobody needs to read it out.
  if (link === 'joining' || link === 'waiting' || phase === 'waiting' || phase === 'paused')
    view.code = spaced(game.code)
  if (link === 'joining') {
    view.title = 'JOINING'
    view.line ||= 'Looking for the host…'
    return view
  }
  if (link === 'stalled') {
    view.warn = true
    view.line ||= 'Connection problem. Waiting for updates…'
  }
  const mine = score[seat],
    theirs = score[1 - seat]
  const status = (i: number) => (ready[i] ? 'ready' : 'not ready')
  const seats = `YOU   ${status(seat)}\nTHEM  ${link === 'waiting' ? 'empty seat' : status(1 - seat)}`
  if (phase === 'waiting' || link === 'waiting') {
    view.seats = seats
    if (mine + theirs) view.seats += `\nSCORE ${mine} : ${theirs}`
    view.ready = ready[seat] ? 'READY. WAITING' : 'READY'
    view.canReady = !ready[seat] && link === 'up'
    if (link === 'waiting') view.line ||= 'Friend opens this same page and picks your yard, or types the code.'
    else view.line ||= 'First to five.'
  } else if (phase === 'over') {
    view.title = mine > theirs ? 'YOU WIN' : 'YOU LOSE'
    view.seats = `SCORE ${mine} : ${theirs}`
    if (ready[1 - seat]) view.seats += '\nThey want a rematch'
    view.ready = ready[seat] ? 'WAITING FOR THEM' : 'REMATCH'
    view.canReady = !ready[seat] && link === 'up'
  } else {
    view.title = phase === 'paused' ? 'PAUSED' : 'MATCH ON'
    view.seats = `SCORE ${mine} : ${theirs}`
    if (phase === 'paused') view.line ||= game.rivalAway ? 'They switched away. Waiting…' : 'Waiting…'
    else view.line ||= 'Click the yard to play. Esc frees the mouse.'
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
  const title = el('h2')
  const code = el('p', 'code')
  const seats = el('p', 'seats')
  const line = el('p', 'line')
  line.setAttribute('role', 'status')

  const browse = el('div')
  let gravity = 400
  const host = button('host', 'HOST DUEL', () => on.host(gravity), 'main')
  const pull = button('gravity', 'GRAV 400', () => {
    gravity = gravities[(gravities.indexOf(gravity) + 1) % gravities.length]
    pull.textContent = 'GRAV ' + gravity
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
    } else if (['Space', 'Enter', 'NumpadEnter', 'Tab'].includes(e.code)) e.stopPropagation()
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
      r.name.textContent = spaced(y.code) + (y.mine ? ' (you)' : '')
      r.info.textContent = `g${y.gravity}  ${full ? 'FULL' : y.players + '/2'}`
      r.row.disabled = full
      r.row.setAttribute(
        'aria-label',
        `Join yard ${y.code}, gravity ${y.gravity}, ${full ? 'full' : y.players + ' of 2 players'}`,
      )
    }
  }

  const put = (e: HTMLElement, text: string) => {
    e.textContent = text
    e.hidden = !text
  }
  let last = '',
    lastYards = '',
    wasBrowsing = false
  function show(state: LobbyState) {
    const v = describe(state)
    const key = JSON.stringify([v, state.captured])
    if (key !== last) {
      last = key
      document.body.dataset.phase = v.phase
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
    }
    const open = JSON.stringify(state.yards)
    if (open !== lastYards) {
      lastYards = open
      list(state.yards)
    }
  }
  return { show }
}
