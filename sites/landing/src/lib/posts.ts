import { getCollection, getEntry, type CollectionEntry } from 'astro:content';
import { computeReadingTime, countWords, sortByDateDesc, toIsoDate, type PostMeta } from './blog';

export interface Post {
  meta: PostMeta;
  entry: CollectionEntry<'blog'>;
}

export interface Author {
  key: string;
  name: string;
  avatar: string;
  bio: string;
  twitter: string;
}

function toPost(entry: CollectionEntry<'blog'>): Post {
  const { data } = entry;
  return {
    entry,
    meta: {
      slug: entry.id,
      title: data.title,
      date: toIsoDate(data.date),
      author: data.author,
      tags: data.tags,
      description: data.description,
      cover: data.cover,
      draft: data.draft,
      readingTime: computeReadingTime(countWords(entry.body ?? '')),
    },
  };
}

/** Published posts, newest first. Drafts are visible in `astro dev` only. */
export async function getPosts(): Promise<Post[]> {
  const entries = await getCollection('blog', (e) => import.meta.env.DEV || !e.data.draft);
  return sortByDateDesc(entries.map(toPost));
}

export async function getAuthor(key: string): Promise<Author | null> {
  const entry = await getEntry('authors', key);
  return entry ? { key, ...entry.data } : null;
}
