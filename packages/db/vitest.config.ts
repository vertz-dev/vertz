import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Carried over from the old vertz.config.ts: PGlite-backed CLI tests (migrate-dev,
    // status, request-scope) spin up a WASM Postgres per test and are 2–3× slower on
    // linux-x64 CI than on macOS/arm64.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    typecheck: {
      enabled: true,
      include: ['src/**/*.test-d.ts'],
      tsconfig: './tsconfig.typecheck.json',
    },
  },
});
