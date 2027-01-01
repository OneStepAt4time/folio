import { appendFile, readFile, stat, writeFile } from 'node:fs/promises'
import budget from './budget.json' with { type: 'json' }
import { seal } from './distribution.mjs'
import metadata from '../package.json' with { type: 'json' }

async function credits() {
  const sources = {
    Folio: 'LICENSE',
    'Sample book': 'public/verne-credit.txt',
    'DM Sans': 'node_modules/@fontsource-variable/dm-sans/LICENSE',
    'Source Serif 4': 'node_modules/@fontsource-variable/source-serif-4/LICENSE',
    Lucide: 'node_modules/lucide/LICENSE',
    'zip.js': 'node_modules/@zip.js/zip.js/LICENSE',
    'image-dimensions': 'node_modules/image-dimensions/license',
    saxes: 'public/saxes-LICENSE.txt',
    xmlchars: 'node_modules/xmlchars/LICENSE',
  }
  const notices = await Promise.all(Object.entries(sources).map(async ([name, path]) => {
    const notice = (await readFile(path, 'utf8')).trim()
    if (!notice) throw new Error(`Missing notice for ${name}.`)
    return name + '\n' + notice
  }))
  return notices.join('\n\n').replaceAll('\r\n', '\n')
}

const path = 'dist/index.html'
const html = await readFile(path, 'utf8')
await writeFile(path, seal(html, await credits(), metadata.version))

const { size } = await stat(path)
const remaining = budget.bytes - size
const margin = (100 * remaining / budget.bytes).toFixed(2)
const summary = `Sealed HTML uses ${size} of ${budget.bytes} bytes. Headroom is ${remaining} bytes (${margin}%).\n`
process.stdout.write(summary)
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary)
