import type { ServerAdapter } from '../types/server-adapter';
import type { NodeAdapterOptions } from './node-adapter';

export interface RuntimeHints {
  hasBun: boolean;
}

function detectRuntime(): RuntimeHints {
  return {
    hasBun: 'Bun' in globalThis,
  };
}

export async function detectAdapter(hints?: RuntimeHints): Promise<ServerAdapter> {
  const runtime = hints ?? detectRuntime();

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
export async function loadNodeAdapter(options?: NodeAdapterOptions): Promise<ServerAdapter> {
  const { createNodeAdapter } = await import('./node-adapter');
  return createNodeAdapter(options);
}
