import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// The core lives in ../core (the Studio's own copy of BadCharacters) and is imported by
// relative path. dedupe makes its `three` / `fflate` imports resolve to this package's copies.
export default defineConfig({
  base: './',
  resolve: { dedupe: ['three', 'fflate'] },
  server: { fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
  worker: { format: 'es' },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
