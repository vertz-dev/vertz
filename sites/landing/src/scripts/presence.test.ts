import { describe, expect, it } from 'vitest';
import { parseServerMessage, presenceUrl } from './presence';

describe('presenceUrl()', () => {
  it('uses wss on https pages', () => {
    expect(presenceUrl({ protocol: 'https:', host: 'vertz.dev' })).toBe(
      'wss://vertz.dev/__presence',
    );
  });

  it('uses ws on http pages and keeps the port', () => {
    expect(presenceUrl({ protocol: 'http:', host: 'localhost:8787' })).toBe(
      'ws://localhost:8787/__presence',
    );
  });
});

describe('parseServerMessage()', () => {
  it('parses a valid frame', () => {
    expect(parseServerMessage('{"t":"join","count":3}')).toEqual({ t: 'join', count: 3 });
  });

  it.each([['not json'], ['null'], ['{"count":1}'], [42]])('rejects %s', (raw) => {
    expect(parseServerMessage(raw)).toBeNull();
  });
});
