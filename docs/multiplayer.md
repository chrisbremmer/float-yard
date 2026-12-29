# Multiplayer design

Two players, one Claude Artifact, no server. The host's page is the authority.

## The channel we actually have

`await claude.use('room')`, declared as `{ room: {} }`. Checked against runtime contract 0.2.114.

- Resolves to `null` when the view can't connect. Signed-in, admitted viewers only. A viewer who came by a public link while signed out never connects.
- There is **no** `room.peer`. Your own entry is `room.peers().find(p => p.sameTab)`. `peers()` includes you. The label is the same in named rooms and changes on reload.
- `presence(patch)` is a whole-object, latest-value-wins mailbox. At most 4 KiB of JSON, sent about 30 times a second. Anyone admitted may use it.
- `emit(topic)` is Editor-only unless opened, never for Viewers, and only 15 to 20 ms faster each way when measured. Float Yard doesn't use it.
- Messages drop, coalesce and arrive in bursts. `join(name)` gives a private group. Names aren't secret.
- Measured live, two tabs on one Mac: calling `presence()` every frame delivers 22 to 23 updates a second, about 107 ms median and 188 ms p95 round trip. Calling it from a 33 ms timer delivered under 14. See [platform.md](platform.md).

So: every packet must stand alone, carry well over 100 ms of motion, and repeat everything unacknowledged.

## Rules

1. **Players move only by their own commands.** The host executes every guest command, in order, when it arrives. It never invents movement for a quiet guest. Prediction therefore equals authority and there is nothing to rubber-band. A quiet guest stands still.
2. **Bounded time.** Commands spend an allowance that accrues one per tick and holds at most 120. A burst can catch up on a stall but can't outrun the clock.
3. **The guest repeats every unacknowledged command** (up to 120, packed in base64) and stops predicting when that window is full.
4. **Both players see the other slightly in the past**, on a playback clock whose delay adapts to delivery. Never extrapolated through walls.
5. **You hit what you saw.** The page steps the game before it reads the network, so the stamp is the frame that was on screen. Every shot carries the opponent's timeline position on the shooter's screen. The Duel rewinds to that pose, for both seats alike, by at most 96 ticks (800 ms).
6. **Earlier shot wins.** A kill opens a 36 tick window. A shot issued before the shooter died still counts when it arrives late. Within 6 ticks of each other is a trade and the point is replayed. This removes most of the host's advantage.
7. **Events are exactly-once**: numbered, repeated until acknowledged, deduplicated by id.
8. **Hidden pages pause the match.** Browsers throttle them, and a hidden host would freeze the world. A hidden page still answers when the other player's updates arrive, so a friend can join while the host is off sending the link. Coming back replays the point with a fresh countdown and the score intact. If someone has just been killed, that point is settled first.
9. **A long silence costs the seat, not the score.** After 20 s the seat opens. For 15 minutes the host remembers who left and the score, and restores both if that player returns. The guest keeps trying by itself.
10. **A room the platform ends is joined again** under the same code, with backoff, for up to 60 s. The match carries on.
11. **Both pages must share the rules.** Bump `version` in `wire.ts` whenever movement, the rifle, the arena or a packet changes. Yards on another version are listed as different and can't be joined.

## Round flow

`waiting` → both ready → `countdown` (3 s first round, 1.5 s after) → `live` → first death → `down` (1.25 s, verdict after 0.3 s) → `countdown` at the next start places, or `over` at five → both ready again → rematch.
There are three pairs of start places. The number of points played picks the pair and who gets which end, so six points give each player every place once.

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
