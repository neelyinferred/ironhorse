import { defineConfig } from 'vitest/config';

// The game runs headless here. test/sim holds the long multi-train runs (collisions, deadlocks).
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
  },
});
