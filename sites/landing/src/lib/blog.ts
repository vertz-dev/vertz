// Pure blog helpers. No `astro:content` import, so they run under Vitest.

export const READING_WPM = 220;

export interface PostMeta {
  slug: string;
  title: string;
  /** ISO date, `YYYY-MM-DD`. */
  date: string;
  author: string;
  tags: string[];
  description: string;
  cover?: string;
  draft: boolean;
  readingTime: number;
}

/**
 * Words in an MDX source, ignoring a leading frontmatter block, code fences,
 * tags and markdown punctuation. Same count as the old landing's blog compiler.
 */
export function countWords(mdx: string): number {
  const bodyOnly = mdx.replace(/^---\r?\n[\s\S]*?\r?\n---/, '');
  const stripped = bodyOnly
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`~\-[\]()]/g, ' ')
    .trim();
  if (!stripped) return 0;
  return stripped.split(/\s+/).filter(Boolean).length;
}

export function computeReadingTime(wordCount: number, wpm = READING_WPM): number {
  if (wordCount <= 0) return 0;
  return Math.max(1, Math.round(wordCount / wpm));
}

/** `Date` (YAML dates parse as UTC midnight) → `YYYY-MM-DD`. */
export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function sortByDateDesc<T extends { meta: { date: string } }>(posts: T[]): T[] {
  return [...posts].sort((a, b) => b.meta.date.localeCompare(a.meta.date));
}

export function collectTags(posts: { tags: string[] }[]): string[] {
  const seen = new Set<string>();
  for (const p of posts) for (const t of p.tags) seen.add(t);
  return Array.from(seen).sort((a, b) => a.localeCompare(b));
}

export interface TocEntry {
  level: 2 | 3;
  text: string;
  id: string;
}

/**
 * Table of contents from Astro's rendered headings (h2/h3 only). Heading text
 * includes the `#` anchor added by the rehype plugin, so it's trimmed off.
 */
export function buildToc(headings: { depth: number; slug: string; text: string }[]): TocEntry[] {
  return headings
    .filter((h) => h.depth === 2 || h.depth === 3)
    .map((h) => ({
      level: h.depth === 2 ? 2 : 3,
      text: h.text.replace(/\s*#$/, '').trim(),
      id: h.slug,
    }));
}
