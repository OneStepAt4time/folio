import assert from 'node:assert/strict'
import { test } from 'node:test'
import { seal, verify } from './distribution.mjs'
import { assertRuntime } from './version.mjs'

const input = '<!doctype html><html><head><script type="module">const tag = "</body>"</script></head>' +
  '<body><p id="build"></p><pre id="credits"></pre></body></html>'
const build = html => seal(html, 'A & B <script>\n</body>', '1.0.0')

test('a closing body string cannot redirect the credit insertion', () => {
  const html = build(input)
  assert.ok(html.includes('const tag = "</body>"'))
  assert.ok(html.includes('A &amp; B &lt;script>'))
  verify(html)
  assert.throws(() => build(html), /fresh Vite/)
  assert.throws(() => verify(html.replace('const tag', 'const txt')), /Policy/)
})

test('incomplete JS, extra scripts and external resources stop packaging', () => {
  assert.throws(() => build(input.replace('</body>', '</script>')))
  assert.throws(() => build(input.replace('</head>', '<script>0</script></head>')), /module/)
  assert.throws(() => build(input.replace('<body>', '<body><img src="photo.png">')), /resource/)
  assert.throws(() => build(input.replace('type="module"', 'type="module" src="external.js"')), /resource/)
})

test('unsupported Node versions have actionable feedback', () => {
  assert.throws(() => assertRuntime('22.8.0'), /Node.js 24/)
  assertRuntime('24.0.0')
})
