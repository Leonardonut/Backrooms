import { defineConfig } from 'vite';

/**
 * Vite config. The game ships zero assets, so the build is a single JS bundle + HTML.
 * `three` is split into its own chunk so the game code chunk stays small and caches well.
 */
export default defineConfig({
  base: './',
  server: { port: 5173, open: false },
  // Workers are ES modules (they import the world generators like the main thread does).
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    testTimeout: 60000,
  },
});
