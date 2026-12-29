# What a Claude Artifact gives a live game

Runtime contract 0.2.114. "Measured" means a private probe page, 2026-12-29, two Chrome tabs in one window on one M1 Pro Mac, same account, one home connection. Both tabs reported visible and drew at 120 fps. **Two homes will be slower.**

## Measured

Each row is about 15 s of simultaneous traffic. Round trip is app to app and includes every wait. Calls are how often the page called `presence()`.

| Calls every | Received per second | Round trip median / p95 / min | Gap between updates median / p95 / max |
| --- | --- | --- | --- |
| 4 ms | 22.9 | 107 / 188 / 76 ms | 41 / 117 / 140 ms |
| 8 ms | 22.2 | 111 / 192 / 75 ms | 42 / 125 / 142 ms |
| 33 ms | 13.8 | 136 / 220 / 77 ms | 68 / 150 / 175 ms |
| 50 ms | 18.0 | 194 / 266 / 125 ms | 50 / 132 / 142 ms |
| 67 ms | 14.5 | 201 / 267 / 147 ms | 67 / 150 / 175 ms |
| 4 ms, 3 KB payload | 23.5 | 92 / 180 / 79 ms | 41 / 117 / 151 ms |
| 4 ms, no emits | 22.7 | 104 / 184 / 75 ms | 41 / 117 / 157 ms |

A separate 48 s run, calling about every 40 ms: 25 calls, 12.4 received, 137 / 215 / 80 ms, longest gap 176 ms.

- **Call `presence()` every frame, not on your own 30 Hz timer.** The runtime coalesces for you. A 33 ms timer lost about 40% of the updates.
- Payload size up to 3 KB cost nothing measurable.
- **Emits** at 5 a second: 70 to 77 ms median and 143 to 167 ms p95 between pages and back, about 36 ms to our own echo. That is roughly 15 to 20 ms faster each way than presence.
- `use('room')` took 1 to 4 ms and `join()` 33 to 66 ms.
- `left` arrived within about 25 ms of the last update when a tab closed or reloaded. A crash or lost network was not tested.
- The peer label is new after a browser reload, but was **kept** when a new version of the artifact reloaded the page. Identify a returning player by your own token, not the label.
- A tab that Chrome treated as hidden fell to one update every 1 to 5 seconds. Its emit listener still answered.
- WebGL 2 works, on the real GPU. `AudioContext` ran at 48 kHz after a click. `sessionStorage` survives a reload.
- W A S D, Space, F, C, R and Ctrl+W keydowns reach the page once it is clicked.
- `#join-482913` on the artifact URL reached `location.hash` inside the frame.

A later run played the real game by script over the live room, same Mac, two tabs. Over one full match and into the rematch: ping 112 ms median and 149 ms p95, 22.5 updates a second, opponent drawn about 134 ms behind, no stalls, no visible jumps in about 3,100 moving frames, no corrections. The guest's page saw 28 hits. The host agreed with 26, and the other 2 were fired after the kill.

## Pointer lock

The live frame carries `allow-pointer-lock`. The live request was refused with `WrongDocumentError`, in a Chrome window that was not in front. The same sandbox attributes on a cross-origin frame in focused local Chrome allowed it, raw and plain. So it should work for a player, but it has **not been seen working live**. Keep drag-to-look as the fallback.

## Documented limits

- Presence: 4 KiB of JSON, whole object, latest value wins, "about 30 times a second".
- Emits: Editors only, unless the topic is declared `interact` for Contributors. Never Viewers. Lossy, "a few a second is polite", and about 40 sends a second shared with presence.
- `use('room')` gives `null` when the view can't connect, which can take over a minute.
- `peers()` includes your own page as `sameTab`. There is no `room.peer`.
- Named rooms are separate but not secret. At most 16 per page.
- A page may be 16 MiB. Float Yard is about 0.6 MiB.
- No WebRTC, WebSocket or fetch to other hosts, so presence and emits are the only live paths.

## Inviting a friend

- The page starts private. Only the owner can share it, from Share on its claude.ai page. Republishing can't change that.
- **Both players must be signed in to Claude.** Signed out, a private artifact showed only "Sign in to view this page". A signed-out visitor to a public link may see the page but can't join a room.
- A friend outside the owner's organization should be invited by name. The platform says invited guests may join where it admits them.
- Every version is reviewed before people outside the organization can open it, and viewers stay on the shared version until the owner moves it forward.

## Unknown

- Two homes, two accounts, an outside guest's access, and whether such a guest may emit.
- Safari, Firefox, Windows. **Ctrl+W closes the tab on Windows and Linux** unless the browser lets the page keep it, so crouch with C.
- Recovery from a dropped network, and behaviour in sessions longer than a few minutes.
