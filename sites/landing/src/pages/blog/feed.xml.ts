import type { APIRoute } from 'astro';
import { getPosts } from '../../lib/posts';
import { buildRssFeed } from '../../lib/rss';
import { SITE_URL } from '../../lib/site';

export const GET: APIRoute = async () => {
  const posts = await getPosts();
  const xml = buildRssFeed(
    posts.map((p) => p.meta),
    { siteUrl: SITE_URL },
  );
  return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
};
