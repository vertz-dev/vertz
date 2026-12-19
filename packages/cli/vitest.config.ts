import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // `*.local.ts` files start real servers; they run via `test:integration` only.
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Carried over from the old root vertz.config.ts `test.timeout`.
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
