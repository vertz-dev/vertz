import { defineConfig } from '@vertz/build';

export default defineConfig([
  {
    entry: ['src/index.ts'],
    dts: true,
    clean: true,
    external: ['@vertz/compiler', 'commander', 'esbuild', 'jiti', 'postgres'],
  },
  {
    entry: ['bin/vertz.ts'],
    dts: false,
    external: ['@vertz/compiler', 'commander', 'esbuild', 'jiti', 'postgres'],
    banner: '#!/usr/bin/env node',
  },
  {
    // The `vertz dev` server process, forked by the dev loop (src/dev-server/dev-loop.ts).
    entry: ['src/dev-server/dev-child.ts'],
    dts: false,
    external: ['@vertz/compiler', 'commander', 'esbuild', 'jiti', 'postgres'],
  },
]);
