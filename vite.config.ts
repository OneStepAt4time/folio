import { gzipSync } from 'node:zlib'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import sample from './src/verne.json' with { type: 'json' }

// Keep the table of contents available without decoding the entire novel.
function packSample() {
  return sample.map(({ title, paragraphs }) => {
    const bytes = gzipSync(JSON.stringify(paragraphs), { level: 9 })
    // RFC 1952 OS field. zlib writes a platform code even for in-memory input.
    bytes[9] = 255
    return { title, gzip: bytes.toString('base64') }
  })
}

export default defineConfig({
  plugins: [
    {
      name: 'folio-sample',
      resolveId(id) {
        if (id === 'virtual:sample') return '\0virtual:sample'
      },
      load(id) {
        if (id === '\0virtual:sample') return 'export default ' + JSON.stringify(packSample())
      },
    },
    viteSingleFile(),
  ],
  server: { fs: { allow: ['src', 'node_modules', 'index.html', 'public'] } },
  // Resolve the inline worker's dependencies before the first local import.
  optimizeDeps: { include: ['@zip.js/zip.js/lib/zip-core-native.js', 'image-dimensions', 'saxes'] },
  // seal.mjs embeds the notices from public/ in the HTML itself.
  build: { target: 'es2022', chunkSizeWarningLimit: 1600, copyPublicDir: false },
})
