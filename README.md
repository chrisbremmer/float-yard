# Float Yard

A low-gravity, first-person visual prototype built in Three.js. The opening view holds at the apex of a jump so you can compare frames. Click to explore the yard.

![Opening frame captured in Chrome](docs/float-yard.png)

## Run

Use Node 22.13+ and a desktop browser with WebGL 2.

```sh
npm ci
npm run dev
```

For an offline copy, run `npm run standalone` and open `dist/Float-Yard.html` in Chrome. The page contains the bundled renderer. All models, textures, lightmaps and HUD graphics are generated locally. The README screenshot is never loaded by the game.

## Controls

| Input | Action |
| --- | --- |
| Click | Capture mouse and start animation. Drag to look if capture is denied. |
| WASD / Left Shift | Move / walk |
| Space / C | Jump / crouch |
| H | Toggle help |
| Esc | Release mouse |
| R | Restore the opening view |

The reference framing is 4:3. Widescreen expands the horizontal view. Try a running jump off the starting ledge toward the first red-banded pillar. Gravity is 400 world units per second squared at 40 units per metre.

## Scope

The jumper follows a looping animation. Health, ammunition and radar contacts are illustrative. There is no combat, audio, networking or persistent state. The controller supports basic exploration and collision, with invisible outer limits. The scene uses a separate camera for the rifle, static projected shadows for the sand and a procedural desert panorama.

## Checks

- `npm test` runs the fixed-step motion and collision tests.
- `npm run build` type-checks and bundles the browser build.
- With the dev server running, use `npx playwright install chromium` once and `npm run test:browser`. The smoke test writes captures to `test-results/`. Set `CHANNEL=chrome` to require pointer lock in installed Chrome. The default test also accepts drag-to-look.
