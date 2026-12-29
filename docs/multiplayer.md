# Multiplayer design

Two players, one Claude Artifact, no server. The host's page is the authority.

## The channel we actually have

`await claude.use('room')`, declared as `{ room: {} }`. Checked against runtime contract 0.2.114.

- Resolves to `null` when the view can't connect. Signed-in, admitted viewers only. A viewer who came by a public link while signed out never connects.
- There is **no** `room.peer`. Your own entry is `room.peers().find(p => p.sameTab)`. `peers()` includes you. The label is the same in named rooms and changes on reload.
- `presence(patch)` is a whole-object, latest-value-wins mailbox. At most 4 KiB of JSON, sent about 30 times a second. Anyone admitted may use it.
- `emit(topic)` is Editor-only unless the topic is declared `interact`, which still excludes Viewers. Never required for play. Emits and presence share about 40 sends a second, and high-rate state doesn't belong in emits.
- Messages drop, coalesce and arrive in bursts. `join(name)` gives a private group. Names aren't secret.
- Measured on Grudgeyard, live, two windows on one computer: 30 sends a second left, **about 14.5 arrived**. Round trip 100 to 118 ms median, 182 to 200 ms p95, longest gap 301 ms.

So: every packet must stand alone, carry about 70 ms of motion, and repeat everything unacknowledged.

## Rules

1. **Players move only by their own commands.** The host executes every guest command, in order, when it arrives. It never invents movement for a quiet guest. Prediction therefore equals authority and there is nothing to rubber-band. A quiet guest stands still.
2. **Bounded time.** Commands spend an allowance that accrues one per tick and holds at most 120. A burst can catch up on a stall but can't outrun the clock.
3. **The guest repeats every unacknowledged command** (up to 120, packed in base64) and stops predicting when that window is full.
4. **Both players see the other slightly in the past**, on a playback clock whose delay adapts to delivery. Never extrapolated through walls.
5. **You hit what you saw.** Every shot carries the opponent's timeline position on the shooter's screen. The Duel rewinds to that pose, for both seats alike, by at most 72 ticks (600 ms).
6. **Earlier shot wins.** A kill opens a 36 tick window. A shot issued before the shooter died still counts when it arrives late. Within 6 ticks of each other is a trade and the point is replayed. This removes most of the host's advantage.
7. **Events are exactly-once**: numbered, repeated until acknowledged, deduplicated by id.
8. **Hidden pages pause the match.** Browsers throttle them, and a hidden host would freeze the world. Coming back replays the point with a fresh countdown and the score intact.

## Round flow

`waiting` → both ready → `countdown` (3 s first round, 1.5 s after) → `live` → first death → `down` (1.25 s, verdict after 0.3 s) → `countdown` on swapped sides, or `over` at five → both ready again → rematch.
`paused` replaces any of countdown, live or down while a player is away or silent, then returns to `countdown`.

## Files

| File | Owns |
| --- | --- |
| `protocol.ts` | Shared types, input quantising, the one simulation step |
| `ballistics.ts` | Pure hit test against walls and a pose |
| `duel.ts` | Authority: rounds, damage, rewind, score |
| `playback.ts` | Adaptive smoothing of a remote timeline |
| `wire.ts` | Packing and validating packets |
| `session.ts` | `HostSession` and `GuestSession`: seats, prediction, acknowledgement |
| `platform.ts` | The only file that touches `claude`. Local BroadcastChannel stand-in for development |
| `avatar.ts` | Drawing the opponent |
| `lobby.ts` | Server list, codes, ready and rematch screens |
