import type { PostMeta } from './blog';

const MAX_ITEMS = 20;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = [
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
] as const;

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** ISO date (`YYYY-MM-DD`) → RFC 822 (`Wed, 22 Apr 2026 00:00:00 GMT`). */
export function toRfc822(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return iso;
  const weekday = WEEKDAYS[date.getUTCDay()] ?? 'Sun';
  const month = MONTHS[date.getUTCMonth()] ?? 'Jan';
  return (
    `${weekday}, ${pad(date.getUTCDate())} ${month} ${date.getUTCFullYear()} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} GMT`
  );
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface RssFeedOptions {
  siteUrl: string;
  channelTitle?: string;
  channelDescription?: string;
}

/** RSS 2.0 feed of the newest published posts. Same shape as the old `/blog/feed.xml`. */
export function buildRssFeed(posts: PostMeta[], options: RssFeedOptions): string {
  const siteUrl = options.siteUrl.replace(/\/+$/, '');
  const items = posts
    .filter((p) => !p.draft)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, MAX_ITEMS);

  const channelTitle = options.channelTitle ?? 'Vertz Blog';
  const channelDescription =
    options.channelDescription ?? 'Notes from building an agent-native framework.';
  const lastBuildDate = items[0]?.date;

  const itemXml = items.map((post) => {
    const postUrl = `${siteUrl}/blog/${post.slug}`;
    return [
      '  <item>',
      `    <title>${escapeXml(post.title)}</title>`,
      `    <link>${escapeXml(postUrl)}</link>`,
      `    <guid isPermaLink="true">${escapeXml(postUrl)}</guid>`,
      `    <pubDate>${toRfc822(post.date)}</pubDate>`,
      `    <description>${escapeXml(post.description)}</description>`,
      ...post.tags.map((tag) => `    <category>${escapeXml(tag)}</category>`),
      '  </item>',
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '<channel>',
    `  <title>${escapeXml(channelTitle)}</title>`,
    `  <link>${escapeXml(`${siteUrl}/blog`)}</link>`,
    `  <description>${escapeXml(channelDescription)}</description>`,
    '  <language>en</language>',
    `  <atom:link href="${escapeXml(`${siteUrl}/blog/feed.xml`)}" rel="self" type="application/rss+xml" />`,
    ...(lastBuildDate ? [`  <lastBuildDate>${toRfc822(lastBuildDate)}</lastBuildDate>`] : []),
    ...itemXml,
    '</channel>',
    '</rss>',
    '',
  ].join('\n');
}
