import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { parse } from 'parse5'

const hash = (value, encoding) => createHash('sha256').update(value).digest(encoding)
const attr = (node, name) => node.attrs.find(a => a.name === name)?.value
const text = node => node.childNodes.map(child => child.value).join('')

function inspect(html) {
  const elements = []
  function collect(node) {
    if (node.tagName) elements.push(node)
    node.childNodes?.forEach(collect)
  }
  collect(parse(html, {
    sourceCodeLocationInfo: true,
    onParseError({ code }) {
      // The bundled ZIP library contains literal binary lookup tables.
      if (!['noncharacter-in-input-stream', 'control-character-in-input-stream'].includes(code)) {
        throw new Error('Malformed build HTML (' + code + ')')
      }
    },
  }))
  const exactlyOne = predicate => {
    const matches = elements.filter(predicate)
    if (matches.length !== 1) throw new Error('Missing or duplicated element in the built reader.')
    return matches[0]
  }
  const head = exactlyOne(n => n.tagName === 'head')
  const byId = id => exactlyOne(n => attr(n, 'id') === id)
  const policies = elements.filter(n => n.tagName === 'meta' && attr(n, 'http-equiv')?.toLowerCase() === 'content-security-policy')
  const scripts = elements.filter(n => n.tagName === 'script')
  if (scripts.filter(n => attr(n, 'type') === 'module').length !== 1 ||
    scripts.length > 2 || scripts.some(n => !text(n).trim() || n.parentNode !== head ||
      (attr(n, 'type') !== 'module' && attr(n, 'id') !== 'initial-theme'))) {
    throw new Error('Expected only the reader module and optional theme initializer.')
  }
  for (const n of elements) {
    const src = attr(n, 'src')
    const href = attr(n, 'href')
    if ((src !== undefined && (n.tagName !== 'img' || !src.startsWith('data:image/'))) ||
        (href !== undefined && !href.startsWith('#') && !(n.tagName === 'link' && attr(n, 'rel') === 'icon' && href.startsWith('data:image/'))) ||
        n.attrs.some(a => a.name.startsWith('on') || a.name === 'srcset')) {
      throw new Error('Unexpected resource or event handler in the reader.')
    }
  }
  return { head, scripts, policies, credits: byId('credits'), build: byId('build') }
}

function policy(scripts) {
  const hashes = scripts.map(n => "'sha256-" + hash(text(n), 'base64') + "'")
  return [
    "default-src 'none'", "base-uri 'none'", "form-action 'none'",
    "script-src " + hashes.join(' '), "style-src 'unsafe-inline'",
    'img-src data: blob:', 'font-src data:', 'worker-src blob:',
  ].join('; ')
}

/** Check what a browser will parse, including the bytes after all insertions. */
export function verify(html) {
  const { head, scripts, policies, credits, build } = inspect(html)
  const meta = policies[0]
  if (policies.length !== 1 || meta.parentNode !== head ||
      meta.sourceCodeLocation.startOffset > scripts[0].sourceCodeLocation.startOffset ||
      attr(meta, 'content') !== policy(scripts)) {
    throw new Error('Content Security Policy does not match the final scripts.')
  }
  if (!text(credits).trim() || !/build [a-f0-9]{12}$/.test(text(build))) throw new Error('Missing release metadata.')
  for (const script of scripts) {
    const type = attr(script, 'type') === 'module' ? 'module' : 'commonjs'
    // Syntax only. In particular a stray closing tag must not truncate a string.
    const check = spawnSync(process.execPath, ['--check', '--input-type=' + type], { input: text(script), timeout: 10000 })
    if (check.status !== 0) throw new Error('Invalid JavaScript in the standalone file.')
  }
}

export function seal(input, notices, version) {
  const html = input.replaceAll('\r\n', '\n')
  const { head, scripts, policies, credits, build } = inspect(html)
  if (policies.length) throw new Error('Expected fresh Vite output.')
  const id = hash(html + notices + version, 'hex').slice(0, 12)
  const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  const insertText = (node, value) => ({
    start: node.sourceCodeLocation.startTag.endOffset,
    end: node.sourceCodeLocation.endTag.startOffset,
    value: escape(value),
  })
  const at = head.sourceCodeLocation.startTag.endOffset
  const edits = [
    { start: at, end: at, value: '\n<meta http-equiv="Content-Security-Policy" content="' + policy(scripts) + '">' },
    insertText(credits, notices),
    insertText(build, 'Folio ' + version + ' · build ' + id),
  ]
  let output = html
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start)) {
    output = output.slice(0, start) + value + output.slice(end)
  }
  verify(output)
  return output
}
