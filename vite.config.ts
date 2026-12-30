import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig({
  plugins: [viteSingleFile()],
  server: { fs: { allow: ['src', 'node_modules', 'index.html', 'public'] } },
  // Resolve the inline worker's dependencies before the first local import.
  optimizeDeps: { include: ['@zip.js/zip.js/lib/zip-core-native.js', 'image-dimensions', 'saxes'] },
  // seal.mjs embeds the notices from public/ in the HTML itself.
  build: { target: 'es2022', chunkSizeWarningLimit: 1600, copyPublicDir: false },
})
