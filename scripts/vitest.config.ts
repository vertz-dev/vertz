import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Repo-level tests; packages run their own Vitest config through turbo. This file lives in
// scripts/ rather than the repo root so that a package without a vitest.config.ts doesn't
// pick it up when Vitest searches parent directories.
// - scripts/__tests__ and oxlint-plugins/__tests__: repo guards and lint rules (`pnpm run test:repo`)
// - tests/tree-shaking: bundles built dist/ (`pnpm run test:tree-shaking`)
export default defineConfig({
  test: {
    root: fileURLToPath(new URL('..', import.meta.url)),
    include: [
      'scripts/__tests__/**/*.test.ts',
      'oxlint-plugins/__tests__/**/*.test.ts',
      'tests/**/*.test.ts',
    ],
    environment: 'node',
  },
});
