// @ts-check
import mdx from '@astrojs/mdx';
import { defineConfig } from 'astro/config';
import { rehypeBlog } from './src/lib/rehype-blog.ts';

// Static build. `dist/` is served by Cloudflare Workers Static Assets; the
// Worker in `src/worker/` only handles what static files cannot
// (presence WebSocket, redirects, 404 status). See wrangler.toml.
export default defineConfig({
  site: 'https://vertz.dev',
  output: 'static',
  // `/manifesto` is built as `manifesto.html`, so URLs keep having no trailing slash.
  trailingSlash: 'never',
  build: { format: 'file' },
  integrations: [
    mdx({
      rehypePlugins: [rehypeBlog],
      // Posts were written for a pipeline without SmartyPants: keep straight quotes.
      smartypants: false,
    }),
  ],
  markdown: {
    shikiConfig: { theme: 'vitesse-dark' },
  },
});
