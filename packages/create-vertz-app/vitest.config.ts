import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Carried over from the old root vertz.config.ts `test.timeout`.
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
