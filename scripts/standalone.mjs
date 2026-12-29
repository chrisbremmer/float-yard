// The prototype has one entry point and creates every texture in memory.
import { readFile, writeFile } from 'node:fs/promises'
const html = await readFile('dist/index.html', 'utf8')
const entry = html.match(/<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"><\/script>/)
if (!entry) throw new Error('Expected one bundled Vite entry')
const code = await readFile('dist/' + entry[1], 'utf8')
const license = await readFile('node_modules/three/LICENSE', 'utf8')
await writeFile(
  'dist/Float-Yard.html',
  html.replace(
    entry[0],
    () =>
      '<script type="module">\n/* Three.js\n' +
      license +
      '*/\n' +
      code.replace(/<\/script/gi, '<\\/script') +
      '\n</script>',
  ),
)
