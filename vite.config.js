import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // three/webgpu alone is past the default warning size.
  build: { chunkSizeWarningLimit: 1500 },
});
