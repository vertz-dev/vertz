import { describe, expect, it } from 'vitest';
import {
  buildToc,
  collectTags,
  computeReadingTime,
  countWords,
  sortByDateDesc,
  toIsoDate,
} from './blog';

describe('countWords()', () => {
  it('ignores a leading frontmatter block', () => {
    expect(countWords('---\ntitle: Hello world\n---\nOne two three')).toBe(3);
  });

  it('keeps counting after a horizontal rule in the body', () => {
    expect(countWords('One two\n\n---\n\nthree four\n\n---\n\nfive')).toBe(5);
  });

  it('ignores code fences, tags and markdown punctuation', () => {
    const mdx = '## Title here\n\n```ts\nconst a = 1;\n```\n\n<Callout>Some *text*</Callout>';
    expect(countWords(mdx)).toBe(4);
  });

  it('returns 0 for an empty body', () => {
    expect(countWords('---\ntitle: x\n---\n')).toBe(0);
  });
});

describe('computeReadingTime()', () => {
  it('rounds to whole minutes at 220 words per minute', () => {
    expect(computeReadingTime(660)).toBe(3);
  });

  it('is at least one minute for any text', () => {
    expect(computeReadingTime(10)).toBe(1);
  });

  it('is 0 for no words', () => {
    expect(computeReadingTime(0)).toBe(0);
  });
});

describe('toIsoDate()', () => {
  it('formats a YAML date (UTC midnight) as YYYY-MM-DD', () => {
    expect(toIsoDate(new Date('2026-04-22T00:00:00Z'))).toBe('2026-04-22');
  });
});

describe('sortByDateDesc()', () => {
  it('puts the newest post first without mutating the input', () => {
    const posts = [{ meta: { date: '2026-01-01' } }, { meta: { date: '2026-03-01' } }];
    expect(sortByDateDesc(posts).map((p) => p.meta.date)).toEqual(['2026-03-01', '2026-01-01']);
    expect(posts[0]?.meta.date).toBe('2026-01-01');
  });
});

describe('collectTags()', () => {
  it('returns every tag once, sorted', () => {
    expect(collectTags([{ tags: ['ui', 'dx'] }, { tags: ['dx', 'auth'] }])).toEqual([
      'auth',
      'dx',
      'ui',
    ]);
  });
});

describe('buildToc()', () => {
  it('keeps h2/h3 and strips the trailing # anchor text', () => {
    expect(
      buildToc([
        { depth: 1, slug: 'title', text: 'Title' },
        { depth: 2, slug: 'the-rule', text: 'The rule#' },
        { depth: 3, slug: 'details', text: 'Details #' },
        { depth: 4, slug: 'deep', text: 'Deep#' },
      ]),
    ).toEqual([
      { level: 2, text: 'The rule', id: 'the-rule' },
      { level: 3, text: 'Details', id: 'details' },
    ]);
  });
});
