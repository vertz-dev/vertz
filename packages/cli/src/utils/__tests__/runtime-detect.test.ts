import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectRuntime } from '../runtime-detect';

describe('detectRuntime', () => {
  const g = globalThis as Record<string, unknown>;
  let savedBun: unknown;
  let hadBun: boolean;

  beforeEach(() => {
    hadBun = 'Bun' in globalThis;
    savedBun = g.Bun;
    delete g.Bun;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (hadBun) {
      g.Bun = savedBun;
    } else {
      delete g.Bun;
    }
  });

  it('returns bun when the Bun global is set', () => {
    g.Bun = {};

    expect(detectRuntime()).toBe('bun');
  });

  it('returns node when the Bun global is not set', () => {
    expect(detectRuntime()).toBe('node');
  });

  it('returns node for a leftover __vtz_runtime global (the vtz runtime is gone)', () => {
    vi.stubGlobal('__vtz_runtime', true);

    expect(detectRuntime()).toBe('node');
  });

  it('detects the current runtime consistently', () => {
    expect(detectRuntime()).toBe(detectRuntime());
  });
});
