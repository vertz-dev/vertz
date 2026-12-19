import { defineConfig } from 'vitest/config';

// Local-only integration tests that start real servers (see
// .claude/rules/integration-test-safety.md). Run with `pnpm --filter @vertz/cli test:integration`
// after `pnpm --filter @vertz/cli build` (the dev test runs dist/vertz.js).
export default defineConfig({
  test: {
    include: ['src/**/*.local.ts'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
