import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['__tests__/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
    // The subpath-export tests import whole packages (vertz/server pulls in @vertz/server and
    // its dependencies). Under a parallel `turbo run test` that first import has taken over
    // vitest's default 5 s.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
