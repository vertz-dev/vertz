// Rehype plugin for blog posts. Reproduces the post-processing of the old
// landing's blog compiler so rendered posts (and their deep links) stay the same:
//
//   - h2/h3 get slug ids, with the same slug algorithm and `-2` suffixes
//     (Astro's own heading-id step keeps ids that are already set)
//   - h2/h3/h4 with an id get a trailing `#` anchor link
//   - links outside vertz.dev open in a new tab and get a `↗` marker
//   - tables are wrapped in a horizontally scrollable div

export interface HastText {
  type: 'text';
  value: string;
}

export interface HastElement {
  type: 'element';
  tagName: string;
  properties: Record<string, unknown>;
  children: HastNode[];
}

export interface HastRoot {
  type: 'root';
  children: HastNode[];
}

export type HastNode = HastRoot | HastElement | HastText | { type: string };

function isElement(node: HastNode): node is HastElement {
  return node.type === 'element';
}

function hasChildren(node: HastNode): node is HastRoot | HastElement {
  return node.type === 'root' || node.type === 'element';
}

function textContent(node: HastNode): string {
  if (node.type === 'text') return (node as HastText).value;
  if (hasChildren(node)) return node.children.map(textContent).join('');
  return '';
}

/** Heading slug: ASCII-folded, lowercase, runs of non-alphanumerics become one `-`. */
export function slugifyHeading(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href) && !/^https?:\/\/([^/]+\.)?vertz\.dev(\/|$)/i.test(href);
}

function el(
  tagName: string,
  properties: Record<string, unknown>,
  children: HastNode[],
): HastElement {
  return { type: 'element', tagName, properties, children };
}

type Visitor = (node: HastElement, index: number, parent: HastRoot | HastElement) => void;

function visit(parent: HastRoot | HastElement, fn: Visitor): void {
  parent.children.forEach((child, index) => {
    if (!isElement(child)) return;
    // `fn` may replace `child` in `parent` (table wrapper). Descend into the
    // original node so the wrapper itself is never visited.
    fn(child, index, parent);
    visit(child, fn);
  });
}

export function transformBlogTree(tree: HastRoot): void {
  const seen = new Map<string, number>();

  visit(tree, (node, index, parent) => {
    const { tagName, properties } = node;

    if ((tagName === 'h2' || tagName === 'h3') && !properties.id) {
      const base = slugifyHeading(textContent(node));
      if (base) {
        const count = seen.get(base) ?? 0;
        properties.id = count === 0 ? base : `${base}-${count + 1}`;
        seen.set(base, count + 1);
      }
    }

    if ((tagName === 'h2' || tagName === 'h3' || tagName === 'h4') && properties.id) {
      node.children.push(
        el(
          'a',
          {
            className: ['heading-anchor'],
            href: `#${String(properties.id)}`,
            ariaLabel: 'Link to this section',
          },
          [{ type: 'text', value: '#' } satisfies HastText],
        ),
      );
    }

    if (tagName === 'a' && typeof properties.href === 'string' && isExternalHref(properties.href)) {
      properties.target ??= '_blank';
      properties.rel ??= ['noopener', 'noreferrer'];
      properties.dataExternal = 'true';
      node.children.push(
        el('span', { ariaHidden: 'true', className: ['external-link-icon'] }, [
          { type: 'text', value: ' ↗' } satisfies HastText,
        ]),
      );
    }

    if (tagName === 'table') {
      parent.children[index] = el('div', { className: ['table-scroll'] }, [node]);
    }
  });
}

/** Rehype plugin (unified attacher). */
export function rehypeBlog() {
  return (tree: HastRoot) => transformBlogTree(tree);
}
