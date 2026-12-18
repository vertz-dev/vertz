// Pure routing for the requests that reach the Worker script.
//
// Static assets are matched first by Cloudflare. Only paths with no asset
// (the presence socket, redirects, unknown URLs) get here.

export const PRESENCE_PATH = '/__presence';

export const INSTALL_SCRIPT_URL =
  'https://raw.githubusercontent.com/vertz-dev/vertz/main/install.sh';

export const DOCS_ORIGIN = 'https://docs.vertz.dev';

export interface Redirect {
  location: string;
  status: 301 | 302;
}

/** Redirects kept from the previous landing worker, so old links keep working. */
export function resolveRedirect(url: URL): Redirect | null {
  const { pathname, search } = url;

  if (pathname === '/vtz/install') {
    return { location: INSTALL_SCRIPT_URL, status: 302 };
  }

  if (pathname === '/docs' || pathname.startsWith('/docs/')) {
    const subpath = pathname.replace(/^\/docs\/?/, '');
    const base = subpath ? `${DOCS_ORIGIN}/${subpath}` : DOCS_ORIGIN;
    return { location: `${base}${search}`, status: 301 };
  }

  return null;
}
