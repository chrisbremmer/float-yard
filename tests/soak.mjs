// Back-to-back matches for about a minute, watching for growth.
// node --experimental-strip-types tests/soak.mjs [url]
import { capture, host, joinCode, kill, open, quantile, ready, report, serve, until } from './helpers/browser.mjs'
const r = report('soak')
const site = await serve(process.argv[2])
const rig = await open(site.url)
try {
  const h = await rig.tab('host', '?delay=20&jitter=5'),
    g = await rig.tab('guest', '?delay=20&jitter=5')
  const code = await host(h)
  await joinCode(g, code)
  await until('up', async () => (await g.see()).link === 'up' && (await h.see()).link === 'up')
  const measure = async (p) => {
    const cdp = await rig.context.newCDPSession(p.page)
    await cdp.send('HeapProfiler.collectGarbage')
    await cdp.detach()
    return p.page.evaluate(() => {
      const list = frames.splice(0)
      const { geometries, textures } = qa.renderer.info.memory
      return { heap: performance.memory.usedJSHeapSize / 2 ** 20, geometries, textures, frames: list, nodes: document.querySelectorAll('*').length }
    })
  }
  const end = Date.now() + Number(process.env.SECONDS || 60) * 1000
  const log = []
  let matches = 0
  await ready(h, g)
  while (Date.now() < end) {
    const p = matches % 2 ? g : h
    await Promise.all([h.live(), g.live()])
    await capture(p)
    for (let n = 1; n <= 5; n++) {
      await kill(p)
      await until('point', async () => (await h.see()).score[matches % 2] === n, 3000)
    }
    await Promise.all([h.phase('over', 5000), g.phase('over', 5000)])
    matches++
    const [a, b] = await Promise.all([measure(h), measure(g)])
    log.push(b)
    for (const [n, m] of [['host', a], ['guest', b]])
      r.note(`match ${matches} ${n}: heap ${m.heap.toFixed(1)} MB, geometries ${m.geometries}, textures ${m.textures}, nodes ${m.nodes}, frame p50 ${quantile(m.frames, 0.5).toFixed(1)} p95 ${quantile(m.frames, 0.95).toFixed(1)} max ${Math.max(...m.frames).toFixed(0)} ms`)
    if (Date.now() < end) await ready(h, g)
  }
  r.ok('several matches in a row', matches >= 2, matches + ' matches')
  r.ok('no GPU resource growth', log.at(-1).geometries <= log[0].geometries + 2 && log.at(-1).textures <= log[0].textures + 2)
  r.ok('heap stays flat', log.at(-1).heap < log[0].heap + 8)
} catch (e) {
  r.ok('completed', false, e.message)
} finally {
  for (const e of rig.errors) r.ok('no page errors', false, e)
  await rig.browser.close()
  await site.close()
}
process.exit(r.failed() ? 1 : 0)
