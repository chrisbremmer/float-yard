# Float Yard

A desktop, single-player practice yard built in Three.js. Jump between the red-banded pillars, brake into a precise first shot, or try to follow the airborne target with a short burst.

![Rifle firing in Chrome](docs/range.png)

## Play

Use Node 22.13+ and a desktop browser with WebGL 2. Run `npm ci` and `npm run dev`, then open the local URL printed by Vite. Click once to capture the mouse and enable sound. The first click never fires.

For a portable copy run `npm run standalone` and open `dist/Float-Yard.html` in Chrome. The single file includes Three.js and generates the models, artwork, lighting and sounds locally. No server, accounts or external assets are required.

| Input | Action |
| --- | --- |
| Mouse / left button | Look / fire. Hold for automatic fire. |
| Drag / F | Look / fire if the browser rejects pointer lock |
| R | Reload |
| WASD / Shift | Move / walk quietly |
| Space / C | Jump / crouch. Crouch after takeoff to tuck your feet. |
| G | Cycle gravity 400, 700 and 800 while grounded |
| B | Toggle assisted or manually timed hops |
| T | Toggle the three stationary targets |
| [ and ] | Adjust sensitivity |
| M or minus and plus | Toggle mute or adjust volume |
| H / Esc | Show controls / release mouse |
| Backspace | Reset the range, score and gravity |

## Three drills

1. **Brake and tap.** From the starting deck, strafe right and briefly tap left before firing. The reticle tightens once horizontal speed falls below half running speed. Try again with a simple key release.
2. **Check the spray.** Fire a full magazine at a nearby wall. Compare the marks with three-round bursts, then repeat while crouched. Recoil moves the actual aim. Spread grows independently. A brief counter-step cannot erase an ongoing burst.
3. **Catch the jumper.** Press T to hide the fixed targets. Try hitting the jumper on takeoff, at the apex and on landing. Switch gravity and jump alongside it. Gravity changes your movement. The target repeats its original training route so you can compare attempts.

## Scope

The Latch rifle carries 24 rounds with unlimited spare magazines. It cycles every 14 steps at 120 Hz. A clean headshot or four body hits drop a target. Limb hits deal slightly less. The two-stage reload and bolt action take 2.3 seconds. The targets use animated mesh intersections and solid cover blocks shots. Targets respawn after 1.65 seconds.

The score shows targets down, headshots and hit percentage. The clock shows practice time. Health and armor are visual placeholders. The targets don't fire back and have no AI. There is no multiplayer. Movement and weapon settings are original tuning choices inspired by early community shooters.

## Verify

- `npm test` checks movement, accuracy, recoil, cadence, reload timing, animated hit detection, cover and respawns.
- `npm run build` type-checks and bundles the game.
- With Vite running, use `npx playwright install chromium` once and `npm run test:browser`. This smoke test also accepts drag-to-look. Use `CHANNEL=chrome npm run test:browser` with installed Chrome to require pointer lock.
- `npm run test:range` uses installed Chrome with scripted mouse and keyboard inputs, a controlled animation clock and drawn HUD checks. Both browser tests accept a URL as an argument after `--`. Captures go to `test-results/`.

![Magazine change in Chrome](docs/reload.png)
