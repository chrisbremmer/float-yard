# Float Yard

A low-gravity browser shooter for two friends, in the spirit of early 2000s community servers. Duel first to five over a shared Claude Artifact, or practise alone on the range. Built in Three.js. Every model, texture and sound is original and generated in the page.

![A duel, seen by the host as the guest returns fire](docs/duel.png)

## Duel

Both players need a desktop browser and must be signed in to Claude.

1. Open the Artifact. One player clicks **Host Duel**, after picking the gravity.
2. The other opens the same page and clicks the yard in the list, or types its six digits and clicks **Join Duel**.
3. Both click **Ready**. That also captures the mouse. First to five wins, and you start from a different place every point. Then Rematch.

Esc frees the mouse. Switching tabs pauses the match, and coming back replays the point. After a refresh you get your seat back. After a longer dropout the host keeps the score for 15 minutes.

![The lobby with one player ready](docs/lobby.png)

If both of you land a kill at the same moment, it's a trade and the point is replayed.

## Run it locally

Use Node 22.13+ and a desktop browser with WebGL 2. Run `npm ci` and `npm run dev`, then open the local URL printed by Vite. Click once to capture the mouse and enable sound. The first click never fires.

To try a duel alone, open the page in two windows. Locally they talk over BroadcastChannel, which works only within one browser. Add `?delay=75&jitter=20&loss=5` to imitate a worse connection. Online play needs the Artifact.

For a portable copy run `npm run standalone` and open `dist/Float-Yard.html` in Chrome. The single file includes Three.js and generates the models, artwork, lighting and sounds locally. No server, accounts or external assets are required.

| Input | Action |
| --- | --- |
| Mouse / left button | Look / fire. Hold for automatic fire. |
| Drag / F | Look / fire if the browser rejects pointer lock |
| R | Reload |
| WASD / Shift | Move / walk quietly |
| Space / C | Jump / crouch. Crouch after takeoff to tuck your feet. |
| G | Cycle gravity 400, 700 and 800 while grounded (range only) |
| B | Toggle assisted or manually timed hops (range only) |
| T | Toggle the three stationary targets (range only) |
| [ and ] | Adjust sensitivity |
| M or minus and plus | Toggle mute or adjust volume |
| H / Esc | Show controls / release mouse |
| Backspace | Reset the range, score and gravity (range only) |

## Three drills

![Rifle firing on the range](docs/range.png)

1. **Brake and tap.** From the starting deck, strafe right and briefly tap left before firing. The reticle tightens once horizontal speed falls below half running speed. Try again with a simple key release.
2. **Check the spray.** Fire a full magazine at a nearby wall. Compare the marks with three-round bursts, then repeat while crouched. Recoil moves the actual aim. Spread grows independently. A brief counter-step cannot erase an ongoing burst.
3. **Catch the jumper.** Press T to hide the fixed targets. Try hitting the jumper on takeoff, at the apex and on landing. Switch gravity and jump alongside it. Gravity changes your movement. The target repeats its original training route so you can compare attempts.

## Scope

The Latch rifle carries 24 rounds with unlimited spare magazines. It cycles every 14 steps at 120 Hz. A clean headshot or four body hits drop a target. Limb hits deal slightly less. The two-stage reload and bolt action take 2.3 seconds. The targets use animated mesh intersections and solid cover blocks shots. Targets respawn after 1.65 seconds.

The score shows targets down, headshots and hit percentage. The clock shows practice time. On the range, health and armor are visual placeholders, and the targets don't fire back. Movement and weapon settings are original tuning choices inspired by early community shooters.

## How multiplayer works

There is no server. The host's page runs the match, and both pages talk through the Artifact's live room, about 20 small updates a second. You move and shoot instantly. The host replays your exact commands and judges each shot against the opponent as you saw them. [docs/multiplayer.md](docs/multiplayer.md) has the design and [docs/platform.md](docs/platform.md) the platform's measured limits.

Known limits:

- The opponent is drawn roughly 0.12 to 0.2 seconds in the past, so you can be hit just after reaching cover.
- The host has no network delay. Fights were even in simulation up to about 170 ms each way. At 250 ms the host won 59% of rounds.
- The host's page decides everything. Play with people you trust.
- If the host closes the page for good, the match ends.
- Tested in Chrome on a Mac. Safari, Firefox and Windows are untested. On Windows and Linux crouch with C, because Ctrl+W closes the tab.

## Publish the Artifact

1. `npm run artifact` writes one self-contained page to `dist/artifact/index.html`.
2. Ask Claude to publish that file as an Artifact with the `room` capability (`{"room": {}}`), or to update the existing one.
3. Share it from its page on claude.ai. New versions stay private until the owner moves the shared version forward. Updating reloads open pages, so don't do it mid-match.

## Verify

- `npm test` checks movement, accuracy, recoil, cadence, reload timing, animated hit detection, cover and respawns. It also plays whole duels over a simulated network with up to 250 ms of delay and 5% loss.
- `npm run build` type-checks and bundles the game.
- With Vite running, use `npx playwright install chromium` once and `npm run test:browser`. This smoke test also accepts drag-to-look. Use `CHANNEL=chrome npm run test:browser` with installed Chrome to require pointer lock.
- `npm run test:duel` plays duels in two real Chrome windows: joining, fighting, rematch, leaving, reloading, and bad connections. Add `-- flow`, `combat`, `seats`, `links` or `rough` to run one part. `npm run test:soak` plays matches back to back and watches memory.
- `node scripts/rig.mjs`, after `npm run artifact`, builds a private page that plays itself and shows live network numbers.
- `npm run test:range` uses installed Chrome with scripted mouse and keyboard inputs, a controlled animation clock and drawn HUD checks. Both browser tests accept a URL as an argument after `--`. Captures go to `test-results/`.

![Magazine change in Chrome](docs/reload.png)
