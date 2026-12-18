export const SITE_URL = 'https://vertz.dev';
export const SITE_NAME = 'Vertz';

export const DEFAULT_TITLE = 'Vertz — The backend framework for agent-usable APIs';
export const DEFAULT_DESCRIPTION =
  'Define a schema and access rules once. Get REST endpoints, an OpenAPI spec and a typed TypeScript SDK that agents and any UI can use.';

export const OG_IMAGE = '/og.png';
export const TWITTER_SITE = '@vinicius_dacal';

export const GITHUB_URL = 'https://github.com/vertz-dev/vertz';
export const DISCORD_URL = 'https://discord.gg/C7JkeBhH5';
export const DOCS_URL = 'https://docs.vertz.dev';

/** `2026-04-22` → `Apr 22, 2026`. Returns the input unchanged if it isn't an ISO date. */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  if (!y || !m || !d || m > 12) return iso;
  return `${months[m - 1]} ${d}, ${y}`;
}

/**
 * Public path of a page. Pages are built as `<name>.html` (`build.format: 'file'`)
 * and served without the extension: `/blog/x.html` → `/blog/x`, `/index.html` → `/`.
 */
export function canonicalPath(pathname: string): string {
  const path = pathname
    .replace(/\.html$/, '')
    .replace(/\/index$/, '/')
    .replace(/(.)\/$/, '$1');
  return path === '' ? '/' : path;
}

/** Absolute URL on vertz.dev for a site path (`/blog` → `https://vertz.dev/blog`). */
export function absoluteUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${SITE_URL}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}
