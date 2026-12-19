import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
    typecheck: {
      enabled: true,
      tsconfig: './tsconfig.typecheck.json',
    },
  },
});
