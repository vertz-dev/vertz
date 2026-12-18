import { describe, expect, it } from 'vitest';
import {
  isExternalHref,
  slugifyHeading,
  transformBlogTree,
  type HastElement,
  type HastNode,
  type HastRoot,
} from './rehype-blog';

const text = (value: string): HastNode => ({ type: 'text', value });
const el = (tagName: string, properties: Record<string, unknown>, children: HastNode[] = []) =>
  ({ type: 'element', tagName, properties, children }) satisfies HastElement;
const root = (...children: HastNode[]): HastRoot => ({ type: 'root', children });

describe('slugifyHeading()', () => {
  it('lowercases and joins words with single dashes', () => {
    expect(slugifyHeading('Rules as data, not functions')).toBe('rules-as-data-not-functions');
  });

  it('folds accents and trims punctuation at both ends', () => {
    expect(slugifyHeading('  "Café" — déjà vu!  ')).toBe('cafe-deja-vu');
  });

  it('turns apostrophes into a dash, like the old compiler', () => {
    expect(slugifyHeading("the session that's scoped")).toBe('the-session-that-s-scoped');
  });
});

describe('isExternalHref()', () => {
  it('treats other domains as external', () => {
    expect(isExternalHref('https://github.com/vertz-dev/vertz')).toBe(true);
  });

  it('treats vertz.dev and its subdomains as internal', () => {
    expect(isExternalHref('https://vertz.dev/blog')).toBe(false);
    expect(isExternalHref('https://docs.vertz.dev/quickstart')).toBe(false);
  });

  it('treats relative and fragment links as internal', () => {
    expect(isExternalHref('/blog')).toBe(false);
    expect(isExternalHref('#the-rule')).toBe(false);
  });

  it('does not match domains that only end in vertz.dev', () => {
    expect(isExternalHref('https://notvertz.dev')).toBe(true);
  });
});

describe('transformBlogTree()', () => {
  describe('Given h2/h3 headings without ids', () => {
    it('then sets slug ids, suffixing duplicates with -2, -3', () => {
      const a = el('h2', {}, [text('Setup')]);
      const b = el('h3', {}, [text('Setup')]);
      const c = el('h2', {}, [text('Setup')]);
      transformBlogTree(root(a, b, c));
      expect([a.properties.id, b.properties.id, c.properties.id]).toEqual([
        'setup',
        'setup-2',
        'setup-3',
      ]);
    });

    it('then uses the text of nested inline elements', () => {
      const h = el('h2', {}, [text('Using '), el('code', {}, [text('rules.where()')])]);
      transformBlogTree(root(h));
      expect(h.properties.id).toBe('using-rules-where');
    });

    it('then appends a # anchor link to the heading', () => {
      const h = el('h2', {}, [text('The rule')]);
      transformBlogTree(root(h));
      expect(h.children.at(-1)).toEqual(
        el(
          'a',
          { className: ['heading-anchor'], href: '#the-rule', ariaLabel: 'Link to this section' },
          [text('#')],
        ),
      );
    });
  });

  describe('Given a heading that already has an id', () => {
    it('then keeps the id', () => {
      const h = el('h2', { id: 'custom' }, [text('Title')]);
      transformBlogTree(root(h));
      expect(h.properties.id).toBe('custom');
    });
  });

  describe('Given an h4 without an id', () => {
    it('then leaves it alone', () => {
      const h = el('h4', {}, [text('Small')]);
      transformBlogTree(root(h));
      expect(h.properties.id).toBeUndefined();
      expect(h.children).toHaveLength(1);
    });
  });

  describe('Given an external link', () => {
    it('then opens it in a new tab, marks it and appends ↗', () => {
      const a = el('a', { href: 'https://github.com' }, [text('GitHub')]);
      transformBlogTree(root(el('p', {}, [a])));
      expect(a.properties).toMatchObject({
        target: '_blank',
        rel: ['noopener', 'noreferrer'],
        dataExternal: 'true',
      });
      expect(a.children.at(-1)).toEqual(
        el('span', { ariaHidden: 'true', className: ['external-link-icon'] }, [text(' ↗')]),
      );
    });

    it('then keeps an existing target', () => {
      const a = el('a', { href: 'https://github.com', target: '_self' }, [text('GitHub')]);
      transformBlogTree(root(a));
      expect(a.properties.target).toBe('_self');
    });
  });

  describe('Given an internal link', () => {
    it('then leaves it unchanged', () => {
      const a = el('a', { href: '/blog' }, [text('Blog')]);
      transformBlogTree(root(a));
      expect(a.properties).toEqual({ href: '/blog' });
      expect(a.children).toHaveLength(1);
    });
  });

  describe('Given a table', () => {
    it('then wraps it in a single scrollable div', () => {
      const table = el('table', {}, [el('tr', {}, [el('td', {}, [text('x')])])]);
      const tree = root(table);
      transformBlogTree(tree);
      expect(tree.children).toEqual([el('div', { className: ['table-scroll'] }, [table])]);
    });
  });
});
