import { describe, expect, it } from 'vitest';
import { DOCS_ORIGIN, INSTALL_SCRIPT_URL, resolveRedirect } from './routes';

const at = (path: string) => resolveRedirect(new URL(path, 'https://vertz.dev'));

describe('resolveRedirect()', () => {
  describe('Given /vtz/install', () => {
    it('then redirects (302) to the install script on GitHub', () => {
      expect(at('/vtz/install')).toEqual({ location: INSTALL_SCRIPT_URL, status: 302 });
    });
  });

  describe('Given /docs', () => {
    it('then redirects (301) to the docs root', () => {
      expect(at('/docs')).toEqual({ location: DOCS_ORIGIN, status: 301 });
    });

    it('then treats /docs/ like /docs', () => {
      expect(at('/docs/')).toEqual({ location: DOCS_ORIGIN, status: 301 });
    });
  });

  describe('Given a /docs/* subpath', () => {
    it('then redirects (301) to the same path on docs.vertz.dev', () => {
      expect(at('/docs/guides/server/codegen')).toEqual({
        location: 'https://docs.vertz.dev/guides/server/codegen',
        status: 301,
      });
    });

    it('then keeps the query string', () => {
      expect(at('/docs/quickstart?ref=x')?.location).toBe(
        'https://docs.vertz.dev/quickstart?ref=x',
      );
    });
  });

  describe('Given a path that only starts with "docs"', () => {
    it('then does not redirect', () => {
      expect(at('/docsearch')).toBeNull();
    });
  });

  describe('Given any other path', () => {
    it('then does not redirect', () => {
      expect(at('/blog/missing-post')).toBeNull();
    });
  });
});
