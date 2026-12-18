import type { PostMeta } from './blog';

export interface BlogPostingLd {
  '@context': 'https://schema.org';
  '@type': 'BlogPosting';
  headline: string;
  description: string;
  image: string;
  datePublished: string;
  author: { '@type': 'Person'; name: string; url?: string };
  publisher: {
    '@type': 'Organization';
    name: 'Vertz';
    logo: { '@type': 'ImageObject'; url: string };
  };
  mainEntityOfPage: string;
}

export interface BlogPostingLdInput {
  meta: PostMeta;
  author: { name: string; twitter: string } | null;
  siteUrl: string;
}

function absolutize(url: string, base: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
}

/** schema.org `BlogPosting` for a post page. */
export function buildBlogPostingLd({ meta, author, siteUrl }: BlogPostingLdInput): BlogPostingLd {
  const base = siteUrl.replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: meta.title,
    description: meta.description,
    image: absolutize(meta.cover ?? '/og.png', base),
    datePublished: meta.date,
    author: author
      ? {
          '@type': 'Person',
          name: author.name,
          url: `https://x.com/${author.twitter.replace(/^@/, '')}`,
        }
      : { '@type': 'Person', name: meta.author },
    publisher: {
      '@type': 'Organization',
      name: 'Vertz',
      logo: { '@type': 'ImageObject', url: `${base}/logo-legacy.png` },
    },
    mainEntityOfPage: `${base}/blog/${meta.slug}`,
  };
}

/** JSON for a `<script type="application/ld+json">`, safe against `</script>` in content. */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
