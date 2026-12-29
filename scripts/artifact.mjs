// Package the offline build as a Claude Artifact page. Run after `standalone`.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
const title = 'Float Yard'
const search =
  'Float Yard is a low-gravity first-person shooter for two players, in the style of early-2000s community servers. ' +
  'Host or join a live first-to-five rifle duel in a sandy stone yard with red stripes, or practise alone on moving targets. ' +
  'Also known as a 1v1 arena FPS or low-grav aim map. Needs a keyboard and mouse.'
let html = await readFile('dist/Float-Yard.html', 'utf8')
// Split at the script so nothing inside the bundled code is ever rewritten.
const start = html.indexOf('<script type="module">')
if (start < 0) throw new Error('Run npm run standalone first')
let head = html.slice(0, start)
if (!/<title>[^<]*<\/title>/.test(head)) throw new Error('Expected a title before the script')
head = head.replace(/\s*<meta name="claude:search"[^>]*>/, '').replace(
  /<title>[^<]*<\/title>/,
  `<title>${title}</title>\n    <meta name="claude:search" content="${search}" />`,
)
html = head + html.slice(start)
const markup = head + html.slice(html.lastIndexOf('</script>'))
if (/(?:src|href)="(?!data:|#)/i.test(markup)) throw new Error('The page must not load other files')
if (Buffer.byteLength(html) > 16 * 1024 * 1024) throw new Error('Over the 16 MiB artifact limit')
await mkdir('dist/artifact', { recursive: true })
await writeFile('dist/artifact/index.html', html)
console.log('dist/artifact/index.html', Math.round(Buffer.byteLength(html) / 1024) + ' KiB')
