import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Two pages: the game (index.html) and the Player's Guide on its own (guide/index.html).
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        guide: resolve(import.meta.dirname, 'guide/index.html'),
      },
    },
  },
});
