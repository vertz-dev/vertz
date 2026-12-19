import { defineConfig } from 'vitest/config';

// `test:integration` sets VERTZ_TEST_INTEGRATION=1 to run the *.local.ts tests,
// which start real servers and stay out of the default (CI) run.
const integration = process.env.VERTZ_TEST_INTEGRATION === '1';

export default defineConfig({
  test: {
    include: integration ? ['src/**/*.local.ts'] : ['src/**/*.test.ts'],
    environment: 'node',
    // Carried over from the old `vtz test --timeout 120000` script.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    typecheck: {
      enabled: !integration,
      include: ['src/**/*.test-d.ts'],
      tsconfig: './tsconfig.json',
    },
  },
});
