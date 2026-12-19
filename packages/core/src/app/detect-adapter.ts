import type { ServerAdapter } from '../types/server-adapter';

export interface RuntimeHints {
  hasBun: boolean;
  hasVtz: boolean;
}

function detectRuntime(): RuntimeHints {
  return {
    hasBun: 'Bun' in globalThis,
    hasVtz: '__vtz_runtime' in globalThis,
  };
}

export async function detectAdapter(hints?: RuntimeHints): Promise<ServerAdapter> {
  const runtime = hints ?? detectRuntime();

  if (runtime.hasVtz) {
    const { createVtzAdapter } = await import('./vtz-adapter');
    return createVtzAdapter();
  }

  if (runtime.hasBun) {
    const { createBunAdapter } = await import('./bun-adapter');
    return createBunAdapter();
  }

  return loadNodeAdapter();
}

/**
 * The Node adapter, imported on demand so `node:http` stays out of bundles
 * (e.g. Workers) that only import the rest of `@vertz/core`.
 */
export async function loadNodeAdapter(): Promise<ServerAdapter> {
  const { createNodeAdapter } = await import('./node-adapter');
  return createNodeAdapter();
}
