// Build the live-test page: the real game plus a scripted player. Private use only.
import { execSync } from 'node:child_process'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
const out = 'dist/rig-build'
execSync('npx vite build --base=./ --outDir ' + out + ' --emptyOutDir', {
  env: { ...process.env, VITE_RIG: '1' },
  stdio: ['ignore', 'ignore', 'inherit'],
})
let html = await readFile(out + '/index.html', 'utf8')
const entry = html.match(/<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"><\/script>/)
const code = (await readFile(out + '/' + entry[1], 'utf8')).replace(/<\/script/gi, '<\\/script')
const driver = await readFile('tests/rig.js', 'utf8')
html = html
  .replace(entry[0], '')
  .replace('<title>Float Yard', '<title>Float Yard test rig')
  .replace('</body>', () => '<script type="module">\n' + code + '\n</script><script type="module">\n' + driver + '</script></body>')
await mkdir('dist/rig', { recursive: true })
await writeFile('dist/rig/index.html', html)
console.log('dist/rig/index.html')
