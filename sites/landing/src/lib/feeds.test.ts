import { describe, expect, it } from 'vitest';
import type { PostMeta } from './blog';
import { buildBlogPostingLd, serializeJsonLd } from './json-ld';
import { renderLlmsTxt, LLMS_TXT } from './llms-txt';
import { buildRssFeed, toRfc822 } from './rss';
import { buildSitemap } from './sitemap';

function post(overrides: Partial<PostMeta> = {}): PostMeta {
  return {
    slug: 'hello',
    title: 'Hello',
    date: '2026-04-22',
    author: 'matheus',
    tags: ['dx'],
    description: 'A post',
    draft: false,
    readingTime: 3,
    ...overrides,
  };
}

describe('toRfc822()', () => {
  it('formats an ISO date as an RFC 822 date at midnight GMT', () => {
    expect(toRfc822('2026-04-22')).toBe('Wed, 22 Apr 2026 00:00:00 GMT');
  });

  it('returns the input when it is not a date', () => {
    expect(toRfc822('soon')).toBe('soon');
  });
});

describe('buildRssFeed()', () => {
  const xml = buildRssFeed(
    [
      post({ slug: 'old', date: '2026-01-01' }),
      post({ slug: 'new', date: '2026-04-22', title: 'A & B' }),
      post({ slug: 'secret', draft: true }),
    ],
    { siteUrl: 'https://vertz.dev/' },
  );

  it('lists published posts newest first', () => {
    expect(xml.indexOf('/blog/new')).toBeLessThan(xml.indexOf('/blog/old'));
  });

  it('leaves drafts out', () => {
    expect(xml).not.toContain('/blog/secret');
  });

  it('escapes XML in titles', () => {
    expect(xml).toContain('<title>A &amp; B</title>');
  });

  it('points the self link at /blog/feed.xml', () => {
    expect(xml).toContain('href="https://vertz.dev/blog/feed.xml"');
  });

  it('uses the newest post date as lastBuildDate', () => {
    expect(xml).toContain('<lastBuildDate>Wed, 22 Apr 2026 00:00:00 GMT</lastBuildDate>');
  });
});

describe('renderLlmsTxt()', () => {
  it('appends a Blog section with every published post', () => {
    const txt = renderLlmsTxt([post(), post({ slug: 'draft', draft: true })]);
    expect(txt).toContain('## Blog');
    expect(txt).toContain('- [Hello](https://vertz.dev/blog/hello) — A post');
    expect(txt).not.toContain('/blog/draft');
  });

  it('returns the static text when there are no posts', () => {
    expect(renderLlmsTxt([])).toBe(LLMS_TXT);
  });
});

describe('buildSitemap()', () => {
  it('writes one <url> per entry with optional fields', () => {
    const xml = buildSitemap([
      { loc: 'https://vertz.dev/', changefreq: 'weekly', priority: 1 },
      { loc: 'https://vertz.dev/blog/hello', lastmod: '2026-04-22' },
    ]);
    expect(xml).toContain('<loc>https://vertz.dev/</loc>');
    expect(xml).toContain('<priority>1.0</priority>');
    expect(xml).toContain('<lastmod>2026-04-22</lastmod>');
    expect(xml.match(/<url>/g)).toHaveLength(2);
  });
});

describe('buildBlogPostingLd()', () => {
  it('uses the cover as image and links the author on X', () => {
    const ld = buildBlogPostingLd({
      meta: post({ cover: '/blog/covers/hello.png' }),
      author: { name: 'Matheus Poleza', twitter: '@matheuspoleza' },
      siteUrl: 'https://vertz.dev',
    });
    expect(ld.image).toBe('https://vertz.dev/blog/covers/hello.png');
    expect(ld.author).toEqual({
      '@type': 'Person',
      name: 'Matheus Poleza',
      url: 'https://x.com/matheuspoleza',
    });
    expect(ld.mainEntityOfPage).toBe('https://vertz.dev/blog/hello');
  });

  it('falls back to the site card and the author key', () => {
    const ld = buildBlogPostingLd({ meta: post(), author: null, siteUrl: 'https://vertz.dev' });
    expect(ld.image).toBe('https://vertz.dev/og.png');
    expect(ld.author).toEqual({ '@type': 'Person', name: 'matheus' });
  });
});

describe('serializeJsonLd()', () => {
  it('escapes < so content cannot close the script tag', () => {
    expect(serializeJsonLd({ a: '</script>' })).toBe('{"a":"\\u003c/script>"}');
  });
});
