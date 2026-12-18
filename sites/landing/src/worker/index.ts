/**
 * vertz.dev — Cloudflare Worker.
 *
 * The site itself is static (Astro build in `dist/`, served by Workers Static
 * Assets, which match first). This script only runs for paths with no asset:
 *
 * 1. `/__presence` — WebSocket to the PresenceRoom Durable Object.
 * 2. Redirects kept from the previous landing (`/docs/*`, `/vtz/install`).
 * 3. Everything else — the static 404 page with a real 404 status.
 */

import { PRESENCE_PATH, resolveRedirect } from './routes';

export { PresenceRoom } from './presence-room';

interface Env {
  ASSETS: Fetcher;
  PRESENCE_ROOM: DurableObjectNamespace;
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === PRESENCE_PATH) {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 });
      }
      const room = env.PRESENCE_ROOM.get(env.PRESENCE_ROOM.idFromName('landing'));
      return room.fetch(request);
    }

    const redirect = resolveRedirect(url);
    if (redirect) {
      return new Response(null, {
        status: redirect.status,
        headers: { Location: redirect.location, ...SECURITY_HEADERS },
      });
    }

    const page = await env.ASSETS.fetch(new URL('/404', url));
    const headers = new Headers(page.headers);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
    headers.set('Cache-Control', 'public, max-age=60');
    return new Response(page.body, { status: 404, headers });
  },
} satisfies ExportedHandler<Env>;
