// Package the offline build as a Claude Artifact page. Run after `standalone`.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
const html = await readFile('dist/Float-Yard.html', 'utf8')
// Check the markup only. The bundled code is never rewritten.
const start = html.indexOf('<script type="module">')
if (start < 0) throw new Error('Run npm run standalone first')
const markup = html.slice(0, start) + html.slice(html.lastIndexOf('</script>'))
if (!/<title>[^<]+<\/title>/.test(markup)) throw new Error('The page needs a title')
if (markup.match(/claude:search/g)?.length !== 1) throw new Error('The page needs one search description')
if (/(?:src|href)="(?!data:|#)/i.test(markup)) throw new Error('The page must not load other files')
if (Buffer.byteLength(html) > 16 * 1024 * 1024) throw new Error('Over the 16 MiB artifact limit')
await mkdir('dist/artifact', { recursive: true })
await writeFile('dist/artifact/index.html', html)
console.log('dist/artifact/index.html', Math.round(Buffer.byteLength(html) / 1024) + ' KiB')
