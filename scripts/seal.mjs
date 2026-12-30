import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

// Hash the final script bytes, after Vite has inlined the worker and assets.
// Browsers normalize CRLF to LF when parsing HTML, including script text.
function policyFor(html) {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  if (!scripts.length || scripts.some(([, attrs, code]) => /\bsrc\s*=/i.test(attrs) || !code.trim())) {
    throw new Error('Expected only inline scripts in the built reader.')
  }
  const hashes = scripts.map(([, , code]) => "'sha256-" + createHash('sha256').update(code).digest('base64') + "'")
  return [
    "default-src 'none'", "base-uri 'none'", "form-action 'none'",
    "script-src " + hashes.join(' '), "style-src 'unsafe-inline'",
    'img-src data: blob:', 'font-src data:', 'worker-src blob:',
  ].join('; ')
}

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
  return notices.join('\n\n').replaceAll('\r\n', '\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
}

const path = 'dist/index.html'
const html = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n')
if (!html.includes('<head>') || !html.includes('</body>') || html.includes('Content-Security-Policy')) {
  throw new Error('Expected fresh Vite output. Run npm run build to regenerate the reader.')
}
const policy = policyFor(html)
const notices = await credits()
await writeFile(path, html
  .replace('<head>', () => `<head>\n<meta http-equiv="Content-Security-Policy" content="${policy}">`)
  .replace('</body>', () => `<pre id="credits" hidden>${notices}</pre>\n</body>`))
