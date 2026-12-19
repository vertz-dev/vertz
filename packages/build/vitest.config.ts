import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // build, bundle and dts tests share fixtures/simple-pkg and its dist/.
    fileParallelism: false,
    typecheck: {
      enabled: true,
      tsconfig: './tsconfig.typecheck.json',
    },
  },
});
