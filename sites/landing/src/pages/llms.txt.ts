import type { APIRoute } from 'astro';
import { renderLlmsTxt } from '../lib/llms-txt';
import { getPosts } from '../lib/posts';

export const GET: APIRoute = async () => {
  const posts = await getPosts();
  return new Response(renderLlmsTxt(posts.map((p) => p.meta)), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
