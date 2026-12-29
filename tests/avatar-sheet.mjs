// Contact sheets of every opponent state, for looking at. Needs a dev server:
//   npx vite --port 5181 &   then   node tests/avatar-sheet.mjs http://localhost:5181
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
await mkdir('test-results', { recursive: true })
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const S = Math.PI / 2
const both = (c) => [{ ...c, angle: 0.35 }, { ...c, angle: S }]
const crouch = { eye: 0.8, duck: true }
const sheets = {
  stance: [
    ...both({}), ...both({ pose: crouch }), ...both({ pose: { pitch: 0.7 } }), ...both({ pose: { pitch: -0.7 } }),
    ...both({ pose: { ...crouch, pitch: 0.5 } }), ...both({ pose: { ...crouch, pitch: -0.4 } }),
    ...both({ pose: { shotAge: 0.005 }, shoot: true }), ...both({ flesh: true }),
  ],
  run: [3, 6, 9, 12, 15, 18, 21, 24].flatMap((n) => [{ frames: 40 + n, vel: [0, 6], angle: S }, { frames: 40 + n, vel: [0, 6], angle: 0.35 }]),
  move: [
    ...both({ frames: 47, vel: [6, 0] }), ...both({ frames: 56, vel: [-6, 0] }), ...both({ frames: 47, vel: [0, -6] }), ...both({ frames: 58, vel: [4.2, 4.2] }),
    ...both({ frames: 44, vel: [0, 2.6] }), ...both({ frames: 52, vel: [0, 2.6] }),
    ...both({ frames: 44, vel: [0, 2.1], pose: crouch }), ...both({ frames: 56, vel: [2.1, 0], pose: crouch }),
  ],
  air: [
    ...both({ frames: 20, pose: { y: 1, vy: 4, ground: false } }), ...both({ frames: 20, pose: { y: 1, vy: -4, ground: false } }),
    ...both({ frames: 20, pose: { ...crouch, y: 1.4, vy: 1, ground: false, tuck: 0.4 } }), ...both({ frames: 20, vel: [4, 4], pose: { ...crouch, y: 1.4, vy: -3, ground: false, tuck: 0.4 } }),
    ...both({ frames: 20, pose: { ground: false, vy: -5 }, last: { ground: true, vy: 0 } }),
  ],
  reload: [0.1, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.9].flatMap((reload) => both({ pose: { reload } })),
  death: [
    ...[6, 14, 22, 30, 60].flatMap((frames) => both({ frames, pose: { dead: true }, up: 1.9, lookY: 0.5, dist: 5 })),
    ...both({ frames: 14, pose: { dead: true, ...crouch }, up: 1.9, lookY: 0.5, dist: 5 }), ...both({ frames: 60, pose: { dead: true, ...crouch }, up: 1.9, lookY: 0.5, dist: 5 }),
    ...both({ frames: 80, pose: { dead: true, ground: false, y: 2 }, up: 1, lookY: -1.4, dist: 5 }),
  ],
}
const only = process.argv[3]
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto((process.argv[2] || 'http://localhost:5181') + '/tests/avatar.html')
  await page.waitForFunction(() => window.ready, null, { timeout: 20000 })
  for (const [name, cells] of Object.entries(sheets)) {
    if (only && !only.split(',').includes(name)) continue
    for (const boxes of name === 'stance' || name === 'air' ? [false, true] : [false]) {
      await page.evaluate(([c, o]) => window.sheet(c, 8, 200, 260, o), [cells, { boxes }])
      await page.locator('canvas').screenshot({ path: `test-results/avatar-${name}${boxes ? '-boxes' : ''}.png` })
    }
  }
  if (errors.length) throw Error(errors.join('\n'))
} finally {
  await browser.close()
}
