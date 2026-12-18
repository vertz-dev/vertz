import { describe, expect, it } from 'vitest';
import { decodeEntities, splitInlineCode } from './html';
import { computeProgress } from './reading-progress';
import { absoluteUrl, canonicalPath, formatDate } from './site';

describe('canonicalPath()', () => {
  it.each([
    ['/', '/'],
    ['/index.html', '/'],
    ['/manifesto.html', '/manifesto'],
    ['/blog.html', '/blog'],
    ['/blog/errors-as-values.html', '/blog/errors-as-values'],
    ['/blog/', '/blog'],
  ])('maps %s to %s', (input, expected) => {
    expect(canonicalPath(input)).toBe(expected);
  });
});

describe('absoluteUrl()', () => {
  it('prefixes site paths with https://vertz.dev', () => {
    expect(absoluteUrl('/og.png')).toBe('https://vertz.dev/og.png');
  });

  it('keeps absolute URLs', () => {
    expect(absoluteUrl('https://example.com/a.png')).toBe('https://example.com/a.png');
  });
});

describe('formatDate()', () => {
  it('formats an ISO date as "Mon D, YYYY"', () => {
    expect(formatDate('2026-04-22')).toBe('Apr 22, 2026');
  });

  it('returns invalid input unchanged', () => {
    expect(formatDate('2026-13-01')).toBe('2026-13-01');
  });
});

describe('decodeEntities()', () => {
  it('decodes named and numeric entities, &amp; last', () => {
    expect(decodeEntities('&lt;a&gt; &quot;b&quot; &#39;c&#x27; &#8594; &amp;lt;')).toBe(
      `<a> "b" 'c' → &lt;`,
    );
  });
});

describe('splitInlineCode()', () => {
  it('puts backticked spans at odd indexes', () => {
    expect(splitInlineCode('use `rules.where()` here')).toEqual(['use ', 'rules.where()', ' here']);
  });
});

describe('computeProgress()', () => {
  it('is 1 when the body fits in the viewport', () => {
    expect(computeProgress({ bodyTop: 0, bodyHeight: 500, viewportHeight: 800 })).toBe(1);
  });

  it('is 0 before the body is scrolled into', () => {
    expect(computeProgress({ bodyTop: 100, bodyHeight: 3000, viewportHeight: 800 })).toBe(0);
  });

  it('is the scrolled fraction of the readable height', () => {
    expect(computeProgress({ bodyTop: -1100, bodyHeight: 3000, viewportHeight: 800 })).toBe(0.5);
  });

  it('is clamped to 1 and 0 for non-finite input', () => {
    expect(computeProgress({ bodyTop: -9000, bodyHeight: 3000, viewportHeight: 800 })).toBe(1);
    expect(computeProgress({ bodyTop: Number.NaN, bodyHeight: 1, viewportHeight: 1 })).toBe(0);
  });
});
