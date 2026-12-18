import type { APIRoute } from 'astro';
import { getPosts } from '../lib/posts';
import { absoluteUrl } from '../lib/site';
import { buildSitemap, type SitemapEntry } from '../lib/sitemap';

export const GET: APIRoute = async () => {
  const posts = await getPosts();
  const entries: SitemapEntry[] = [
    { loc: absoluteUrl('/'), changefreq: 'weekly', priority: 1 },
    { loc: absoluteUrl('/manifesto'), changefreq: 'monthly', priority: 0.8 },
    { loc: absoluteUrl('/openapi'), changefreq: 'monthly', priority: 0.7 },
    { loc: absoluteUrl('/blog'), changefreq: 'weekly', priority: 0.8 },
    ...posts.map(
      (p): SitemapEntry => ({
        loc: absoluteUrl(`/blog/${p.meta.slug}`),
        lastmod: p.meta.date,
        changefreq: 'yearly',
        priority: 0.6,
      }),
    ),
    { loc: absoluteUrl('/llms.txt'), changefreq: 'monthly', priority: 0.7 },
  ];
  return new Response(buildSitemap(entries), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
