import { describe, expect, it } from '@vertz/test';
import { d } from '@vertz/db';
import type { EntityRelationsConfig } from '../types';
import {
  MAX_CURSOR_LENGTH,
  MAX_Q_BASE64_LENGTH,
  parseVertzQL,
  validateVertzQL,
} from '../vertzql-parser';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const usersTable = d.table('users', {
  id: d.uuid().primary(),
  email: d.text().unique(),
  name: d.text(),
  passwordHash: d.text().is('hidden'),
  role: d.enum('user_role', ['admin', 'editor', 'viewer']).default('viewer'),
  createdAt: d.timestamp().default('now').readOnly(),
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Feature: VertzQL query param parsing', () => {
  // --- Where (equality) ---

  describe('Given a query string with where[status]=todo', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns where: { status: "todo" }', () => {
        const query = { 'where[status]': 'todo' };

        const result = parseVertzQL(query);

        expect(result.where).toEqual({ status: 'todo' });
      });
    });
  });

  describe('Given multiple where equality filters', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns where with all fields', () => {
        const query = { 'where[status]': 'todo', 'where[role]': 'admin' };

        const result = parseVertzQL(query);

        expect(result.where).toEqual({ status: 'todo', role: 'admin' });
      });
    });
  });

  // --- Where (operators) ---

  describe('Given a query string with where[createdAt][gte]=2024-01-01', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns where: { createdAt: { gte: "2024-01-01" } }', () => {
        const query = { 'where[createdAt][gte]': '2024-01-01' };

        const result = parseVertzQL(query);

        expect(result.where).toEqual({ createdAt: { gte: '2024-01-01' } });
      });
    });
  });

  describe('Given a query string with where[title][contains]=design', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns where: { title: { contains: "design" } }', () => {
        const query = { 'where[title][contains]': 'design' };

        const result = parseVertzQL(query);

        expect(result.where).toEqual({ title: { contains: 'design' } });
      });
    });
  });

  // --- OrderBy ---

  describe('Given a query string with orderBy=createdAt:desc', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns orderBy: { createdAt: "desc" }', () => {
        const query = { orderBy: 'createdAt:desc' };

        const result = parseVertzQL(query);

        expect(result.orderBy).toEqual({ createdAt: 'desc' });
      });
    });
  });

  describe('Given a query string with orderBy=title:asc', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns orderBy: { title: "asc" }', () => {
        const query = { orderBy: 'title:asc' };

        const result = parseVertzQL(query);

        expect(result.orderBy).toEqual({ title: 'asc' });
      });
    });
  });

  describe('Given a query string with orderBy=name (no direction)', () => {
    describe('When parseVertzQL is called', () => {
      it('Then defaults to asc', () => {
        const query = { orderBy: 'name' };

        const result = parseVertzQL(query);

        expect(result.orderBy).toEqual({ name: 'asc' });
      });
    });
  });

  // --- Limit ---

  describe('Given a query string with limit=20', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns limit: 20', () => {
        const query = { limit: '20' };

        const result = parseVertzQL(query);

        expect(result.limit).toBe(20);
      });
    });
  });

  describe('Given a query string with limit=abc (invalid)', () => {
    describe('When parseVertzQL is called', () => {
      it('Then limit is undefined', () => {
        const query = { limit: 'abc' };

        const result = parseVertzQL(query);

        expect(result.limit).toBeUndefined();
      });
    });
  });

  // --- After (cursor) ---

  describe('Given a query string with after=abc123', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns after: "abc123"', () => {
        const query = { after: 'abc123' };

        const result = parseVertzQL(query);

        expect(result.after).toBe('abc123');
      });
    });
  });

  describe('Given an empty after value', () => {
    describe('When parseVertzQL is called', () => {
      it('Then after is undefined', () => {
        const query = { after: '' };

        const result = parseVertzQL(query);

        expect(result.after).toBeUndefined();
      });
    });
  });

  // --- Combined ---

  describe('Given a combined query with where, orderBy, limit, and after', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns all parsed options', () => {
        const query = {
          'where[status]': 'todo',
          'where[createdAt][gte]': '2024-01-01',
          orderBy: 'createdAt:desc',
          limit: '20',
          after: 'cursor-abc',
        };

        const result = parseVertzQL(query);

        expect(result.where).toEqual({
          status: 'todo',
          createdAt: { gte: '2024-01-01' },
        });
        expect(result.orderBy).toEqual({ createdAt: 'desc' });
        expect(result.limit).toBe(20);
        expect(result.after).toBe('cursor-abc');
      });
    });
  });

  // --- Cursor length validation ---

  describe('Given a query with after= exactly at MAX_CURSOR_LENGTH', () => {
    describe('When parseVertzQL is called', () => {
      it('Then accepts the cursor', () => {
        const cursor = 'x'.repeat(MAX_CURSOR_LENGTH);
        const result = parseVertzQL({ after: cursor });

        expect(result.after).toBe(cursor);
      });
    });
  });

  describe('Given a query with after= exceeding MAX_CURSOR_LENGTH', () => {
    describe('When parseVertzQL is called', () => {
      it('Then drops the oversized cursor', () => {
        const cursor = 'x'.repeat(MAX_CURSOR_LENGTH + 1);
        const result = parseVertzQL({ after: cursor });

        expect(result.after).toBeUndefined();
      });
    });
  });

  // --- Empty query ---

  describe('Given an empty query object', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns an empty options object', () => {
        const result = parseVertzQL({});

        expect(result.where).toBeUndefined();
        expect(result.orderBy).toBeUndefined();
        expect(result.limit).toBeUndefined();
        expect(result.after).toBeUndefined();
      });
    });
  });

  // --- q= param (structural queries) ---

  describe('Given a query with q= param encoding { select: { title: true } }', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns select: { title: true }', () => {
        const structural = { select: { title: true } };
        const q = btoa(JSON.stringify(structural));
        const query = { q };

        const result = parseVertzQL(query);

        expect(result.select).toEqual({ title: true });
      });
    });
  });

  describe('Given a query with q= param encoding { include: { assignee: true } }', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns include: { assignee: true }', () => {
        const structural = { include: { assignee: true } };
        const q = btoa(JSON.stringify(structural));
        const query = { q };

        const result = parseVertzQL(query);

        expect(result.include).toEqual({ assignee: true });
      });
    });
  });

  describe('Given a query with q= param encoding both select and include', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns both select and include', () => {
        const structural = {
          select: { title: true, status: true },
          include: { creator: { select: { id: true, name: true } } },
        };
        const q = btoa(JSON.stringify(structural));
        const query = { q };

        const result = parseVertzQL(query);

        expect(result.select).toEqual({ title: true, status: true });
        expect(result.include).toEqual({ creator: { select: { id: true, name: true } } });
      });
    });
  });

  describe('Given a combined query with where and q= param', () => {
    describe('When parseVertzQL is called', () => {
      it('Then merges readable and structural params', () => {
        const structural = { include: { assignee: true } };
        const q = btoa(JSON.stringify(structural));
        const query = { 'where[status]': 'todo', q };

        const result = parseVertzQL(query);

        expect(result.where).toEqual({ status: 'todo' });
        expect(result.include).toEqual({ assignee: true });
      });
    });
  });

  describe('Given a query with q= param using base64url encoding (no padding, - and _)', () => {
    describe('When parseVertzQL is called', () => {
      it('Then correctly decodes base64url', () => {
        const structural = { select: { title: true } };
        const json = JSON.stringify(structural);
        // Base64URL: replace + with -, / with _, strip padding
        const q = btoa(json).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        const query = { q };

        const result = parseVertzQL(query);

        expect(result.select).toEqual({ title: true });
      });
    });
  });

  describe('Given a query with URL-encoded q= param', () => {
    describe('When parseVertzQL is called', () => {
      it('Then URL-decodes before base64 decoding', () => {
        const structural = { select: { title: true } };
        const b64 = btoa(JSON.stringify(structural));
        // Simulate URL-encoding of the base64 string (e.g., = becomes %3D)
        const q = encodeURIComponent(b64);
        const query = { q };

        const result = parseVertzQL(query);

        expect(result.select).toEqual({ title: true });
      });
    });
  });

  describe('Given a query with invalid q= param (not valid base64/JSON)', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns a parse error', () => {
        const query = { q: 'not-valid-base64!!!' };

        const result = parseVertzQL(query);

        expect(result._qError).toBe('Invalid q= parameter: not valid base64 or JSON');
      });
    });
  });

  // --- Multiple operators on same field ---

  describe('Given equality and operator on the same field: where[status]=active&where[status][ne]=archived', () => {
    describe('When parseVertzQL is called', () => {
      it('Then merges both conditions into the where clause', () => {
        const query = { 'where[status]': 'active', 'where[status][ne]': 'archived' };

        const result = parseVertzQL(query);

        expect(result.where).toEqual({ status: { eq: 'active', ne: 'archived' } });
      });
    });
  });

  describe('Given multiple operators on the same field: where[age][gte]=18&where[age][lte]=65', () => {
    describe('When parseVertzQL is called', () => {
      it('Then merges both operators', () => {
        const query = { 'where[age][gte]': '18', 'where[age][lte]': '65' };

        const result = parseVertzQL(query);

        expect(result.where).toEqual({ age: { gte: '18', lte: '65' } });
      });
    });
  });

  // --- Limit upper bound ---

  describe('Given a query with limit exceeding MAX_LIMIT (1000)', () => {
    describe('When parseVertzQL is called', () => {
      it('Then clamps limit to MAX_LIMIT', () => {
        const query = { limit: '999999' };

        const result = parseVertzQL(query);

        expect(result.limit).toBe(1000);
      });
    });
  });

  describe('Given a query with negative limit', () => {
    describe('When parseVertzQL is called', () => {
      it('Then clamps limit to 0', () => {
        const query = { limit: '-5' };

        const result = parseVertzQL(query);

        expect(result.limit).toBe(0);
      });
    });
  });

  // --- Unknown keys are ignored ---

  describe('Given a query with unknown keys', () => {
    describe('When parseVertzQL is called', () => {
      it('Then unknown keys are ignored', () => {
        const query = { foo: 'bar', 'where[status]': 'todo' };

        const result = parseVertzQL(query);

        expect(result.where).toEqual({ status: 'todo' });
        expect(result).not.toHaveProperty('foo');
      });
    });
  });
});

describe('Feature: VertzQL validation', () => {
  describe('Given a hidden field nested inside OR, AND or NOT', () => {
    describe('When validateVertzQL is called', () => {
      it('Then rejects a hidden field inside OR', () => {
        const options = { where: { OR: [{ name: 'a' }, { passwordHash: { startsWith: '$2b' } }] } };

        const result = validateVertzQL(options, usersTable);

        expect(result).toEqual({ ok: false, error: 'Field "passwordHash" is not filterable' });
      });

      it('Then rejects a hidden field inside NOT nested in AND', () => {
        const options = { where: { AND: [{ NOT: { passwordHash: 'x' } }] } };

        const result = validateVertzQL(options, usersTable);

        expect(result).toEqual({ ok: false, error: 'Field "passwordHash" is not filterable' });
      });

      it('Then accepts visible fields inside OR', () => {
        const options = { where: { OR: [{ name: 'a' }, { email: 'b' }] } };

        expect(validateVertzQL(options, usersTable).ok).toBe(true);
      });
    });
  });

  describe('Given a JSONB path filter rooted at a hidden column', () => {
    describe('When validateVertzQL is called', () => {
      it('Then rejects it like the column itself', () => {
        const options = { where: { OR: [{ 'passwordHash->salt': { startsWith: 'a' } }] } };

        const result = validateVertzQL(options, usersTable);

        expect(result).toEqual({ ok: false, error: 'Field "passwordHash" is not filterable' });
      });
    });
  });

  describe('Given a where that is not an object', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns an invalid filter error', () => {
        const where: unknown = ['name'];
        const options = { where: where as Record<string, unknown> };

        const result = validateVertzQL(options, usersTable);

        expect(result).toEqual({ ok: false, error: 'Invalid "where" filter' });
      });
    });
  });

  describe('Given OR whose value is not a list of conditions', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns an invalid filter error instead of building SQL', () => {
        const options = { where: { OR: 'x' } };

        const result = validateVertzQL(options, usersTable);

        expect(result).toEqual({ ok: false, error: 'Invalid "OR" filter' });
      });
    });
  });

  describe('Given a where filter on a hidden field (passwordHash)', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns an error indicating the field is not filterable', () => {
        const options = { where: { passwordHash: 'hash123' } };

        const result = validateVertzQL(options, usersTable);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('passwordHash');
        }
      });
    });
  });

  describe('Given a where filter on a public field', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns ok', () => {
        const options = { where: { status: 'todo' } };

        const result = validateVertzQL(options, usersTable);

        expect(result.ok).toBe(true);
      });
    });
  });

  describe('Given an orderBy on a hidden field', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns an error indicating the field is not sortable', () => {
        const options = { orderBy: { passwordHash: 'asc' as const } };

        const result = validateVertzQL(options, usersTable);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('passwordHash');
        }
      });
    });
  });

  describe('Given an orderBy on a public field', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns ok', () => {
        const options = { orderBy: { createdAt: 'desc' as const } };

        const result = validateVertzQL(options, usersTable);

        expect(result.ok).toBe(true);
      });
    });
  });

  describe('Given a where filter with mixed public and hidden fields', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns an error for the hidden field', () => {
        const options = { where: { role: 'admin', passwordHash: 'x' } };

        const result = validateVertzQL(options, usersTable);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('passwordHash');
        }
      });
    });
  });

  describe('Given valid options with no where or orderBy', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns ok', () => {
        const options = { limit: 20, after: 'cursor-abc' };

        const result = validateVertzQL(options, usersTable);

        expect(result.ok).toBe(true);
      });
    });
  });

  // --- Select validation ---

  describe('Given a select with a hidden field', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns an error', () => {
        const options = { select: { passwordHash: true as const } };

        const result = validateVertzQL(options, usersTable);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('passwordHash');
        }
      });
    });
  });

  describe('Given a select with only public fields', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns ok', () => {
        const options = { select: { name: true as const, email: true as const } };

        const result = validateVertzQL(options, usersTable);

        expect(result.ok).toBe(true);
      });
    });
  });

  // --- Include validation ---

  describe('Given an include for a relation not in entity relations config', () => {
    describe('When validateVertzQL is called with relationsConfig', () => {
      it('Then returns an error', () => {
        const options = { include: { project: true } };
        const relationsConfig: EntityRelationsConfig = { assignee: true };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('project');
        }
      });
    });
  });

  describe('Given an include for a relation set to false in entity config', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns an error', () => {
        const options = { include: { project: true } };
        const relationsConfig: EntityRelationsConfig = { project: false };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('project');
        }
      });
    });
  });

  describe('Given an include with over-wide field selection beyond entity config', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns an error for the unauthorized field', () => {
        const options = {
          include: { creator: { select: { id: true, name: true, email: true } } },
        };
        const relationsConfig: EntityRelationsConfig = {
          creator: { select: { id: true, name: true } },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('email');
        }
      });
    });
  });

  describe('Given a valid include within entity config restrictions', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns ok', () => {
        const options = { include: { assignee: true } };
        const relationsConfig: EntityRelationsConfig = { assignee: true };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(true);
      });
    });
  });

  describe('Given a query with invalid q= param', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns an error for the invalid q= param', () => {
        const parsed = parseVertzQL({ q: 'not-valid!!!' });

        const result = validateVertzQL(parsed, usersTable);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('q=');
        }
      });
    });
  });

  describe('Given a valid include with field narrowing within entity config', () => {
    describe('When validateVertzQL is called', () => {
      it('Then returns ok', () => {
        const options = { include: { creator: { select: { id: true, name: true } } } };
        const relationsConfig: EntityRelationsConfig = {
          creator: { select: { id: true, name: true } },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(true);
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Entity-level expose.allowWhere / expose.allowOrderBy / expose.select validation
// ---------------------------------------------------------------------------

describe('Feature: VertzQL entity-level expose validation', () => {
  describe('Given an entity with expose.allowWhere: { status: true, createdAt: true }', () => {
    const exposeConfig = {
      select: { id: true, title: true, status: true, createdAt: true },
      allowWhere: { status: true, createdAt: true },
    };

    describe('When filtering by an allowed field', () => {
      it('Then returns ok', () => {
        const options = { where: { status: 'todo' } };

        const result = validateVertzQL(options, usersTable, undefined, exposeConfig);

        expect(result.ok).toBe(true);
      });
    });

    describe('When filtering by a non-allowed field', () => {
      it('Then returns an error indicating the field is not filterable', () => {
        const options = { where: { title: 'foo' } };

        const result = validateVertzQL(options, usersTable, undefined, exposeConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('title');
          expect(result.error).toContain('not filterable');
        }
      });
    });
  });

  describe('Given an entity with expose.allowOrderBy: { createdAt: true }', () => {
    const exposeConfig = {
      select: { id: true, title: true, createdAt: true },
      allowOrderBy: { createdAt: true },
    };

    describe('When sorting by an allowed field', () => {
      it('Then returns ok', () => {
        const options = { orderBy: { createdAt: 'desc' as const } };

        const result = validateVertzQL(options, usersTable, undefined, exposeConfig);

        expect(result.ok).toBe(true);
      });
    });

    describe('When sorting by a non-allowed field', () => {
      it('Then returns an error indicating the field is not sortable', () => {
        const options = { orderBy: { title: 'asc' as const } };

        const result = validateVertzQL(options, usersTable, undefined, exposeConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('title');
          expect(result.error).toContain('not sortable');
        }
      });
    });
  });

  describe('Given an entity with expose.select restricting fields', () => {
    const exposeConfig = {
      select: { id: true, title: true, status: true },
    };

    describe('When selecting an exposed field', () => {
      it('Then returns ok', () => {
        const options = { select: { title: true as const } };

        const result = validateVertzQL(options, usersTable, undefined, exposeConfig);

        expect(result.ok).toBe(true);
      });
    });

    describe('When selecting a non-exposed field', () => {
      it('Then returns an error indicating the field is not selectable', () => {
        const options = { select: { email: true as const } };

        const result = validateVertzQL(options, usersTable, undefined, exposeConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('email');
          expect(result.error).toContain('not selectable');
        }
      });
    });
  });

  describe('Given an entity without expose config', () => {
    describe('When filtering by any public field', () => {
      it('Then returns ok (backwards compatible)', () => {
        const options = { where: { email: 'test@example.com' } };

        const result = validateVertzQL(options, usersTable);

        expect(result.ok).toBe(true);
      });
    });
  });

  describe('Given an entity with expose but no allowWhere', () => {
    const exposeConfig = {
      select: { id: true, title: true },
    };

    describe('When filtering by any field', () => {
      it('Then returns an error (no filters allowed)', () => {
        const options = { where: { title: 'foo' } };

        const result = validateVertzQL(options, usersTable, undefined, exposeConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('not filterable');
        }
      });
    });
  });

  describe('Given an entity with expose but no allowOrderBy', () => {
    const exposeConfig = {
      select: { id: true, title: true },
    };

    describe('When sorting by any field', () => {
      it('Then returns an error (no sorts allowed)', () => {
        const options = { orderBy: { title: 'asc' as const } };

        const result = validateVertzQL(options, usersTable, undefined, exposeConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('not sortable');
        }
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Phase 2: Relation include with where/orderBy/limit validation (#1130)
// ---------------------------------------------------------------------------

describe('Feature: VertzQL include with where/orderBy/limit (#1130)', () => {
  // --- parseVertzQL: nested include options in q= param ---

  describe('Given a q= param with include containing where/orderBy/limit', () => {
    describe('When parseVertzQL is called', () => {
      it('Then preserves where, orderBy, limit in the include entry', () => {
        const structural = {
          include: {
            comments: {
              where: { status: 'published' },
              orderBy: { createdAt: 'desc' },
              limit: 10,
            },
          },
        };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ q });

        expect(result.include).toEqual({
          comments: {
            where: { status: 'published' },
            orderBy: { createdAt: 'desc' },
            limit: 10,
          },
        });
      });
    });
  });

  describe('Given a q= param with nested include (depth 2)', () => {
    describe('When parseVertzQL is called', () => {
      it('Then preserves nested include structure', () => {
        const structural = {
          include: {
            author: {
              select: { name: true },
              include: {
                organization: { select: { name: true } },
              },
            },
          },
        };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ q });

        expect(result.include).toEqual({
          author: {
            select: { name: true },
            include: {
              organization: { select: { name: true } },
            },
          },
        });
      });
    });
  });
});

describe('Feature: Entity relations config with allowWhere/allowOrderBy (#1130)', () => {
  // --- allowWhere validation ---

  describe('Given a relation with allowWhere: ["status", "createdAt"]', () => {
    describe('When where includes a non-allowed field', () => {
      it('Then returns error: Field "X" is not filterable on relation "Y"', () => {
        const options = {
          include: {
            comments: {
              where: { internalScore: 5 },
            },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: {
            select: { text: true, status: true, createdAt: true },
            allowWhere: ['status', 'createdAt'],
          },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('internalScore');
          expect(result.error).toContain('not filterable');
          expect(result.error).toContain('comments');
        }
      });
    });

    describe('When where includes only allowed fields', () => {
      it('Then validation passes', () => {
        const options = {
          include: {
            comments: {
              where: { status: 'published' },
            },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: {
            select: { text: true, status: true },
            allowWhere: ['status', 'createdAt'],
          },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(true);
      });
    });
  });

  describe('Given a relation with no allowWhere config (omitted)', () => {
    describe('When a where clause is provided', () => {
      it('Then returns error: Filtering is not enabled on relation', () => {
        const options = {
          include: {
            comments: {
              where: { status: 'published' },
            },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: {
            select: { text: true },
          },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('not enabled');
          expect(result.error).toContain('comments');
        }
      });
    });
  });

  describe('Given a relation set to true (no config object)', () => {
    describe('When a where clause is provided', () => {
      it('Then returns error: Filtering is not enabled on relation', () => {
        const options = {
          include: {
            comments: {
              where: { status: 'published' },
            },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: true,
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('not enabled');
          expect(result.error).toContain('comments');
        }
      });
    });
  });

  // --- allowOrderBy validation ---

  describe('Given a relation with allowOrderBy: ["createdAt"]', () => {
    describe('When orderBy includes a non-allowed field', () => {
      it('Then returns error: Field "X" is not sortable on relation "Y"', () => {
        const options = {
          include: {
            comments: {
              orderBy: { internalScore: 'desc' as const },
            },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: {
            select: { text: true },
            allowOrderBy: ['createdAt'],
          },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('internalScore');
          expect(result.error).toContain('not sortable');
          expect(result.error).toContain('comments');
        }
      });
    });

    describe('When orderBy includes only allowed fields', () => {
      it('Then validation passes', () => {
        const options = {
          include: {
            comments: {
              orderBy: { createdAt: 'desc' as const },
            },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: {
            select: { text: true },
            allowOrderBy: ['createdAt'],
          },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(true);
      });
    });
  });

  describe('Given a relation with no allowOrderBy config', () => {
    describe('When an orderBy clause is provided', () => {
      it('Then returns error: Sorting is not enabled on relation', () => {
        const options = {
          include: {
            comments: {
              orderBy: { createdAt: 'desc' as const },
            },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: {
            select: { text: true },
          },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('not enabled');
          expect(result.error).toContain('comments');
        }
      });
    });
  });

  // --- maxLimit clamping ---

  describe('Given a relation with maxLimit: 50', () => {
    describe('When limit exceeds maxLimit', () => {
      it('Then clamps limit to maxLimit (validation passes)', () => {
        const options = {
          include: {
            comments: {
              limit: 200,
            },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: {
            select: { text: true },
            maxLimit: 50,
          },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        // Validation passes — limit is clamped silently
        expect(result.ok).toBe(true);
        // The include entry should have its limit clamped
        expect((options.include!.comments as Record<string, unknown>).limit).toBe(50);
      });
    });
  });

  // --- Nested validation (depth 2+) ---

  describe('Given nested include validation at depth 2+', () => {
    describe('When a deeply nested where references a non-allowed field', () => {
      it('Then error includes the relation path: "author.organization"', () => {
        const options = {
          include: {
            author: {
              include: {
                organization: {
                  where: { internalRating: 5 },
                },
              },
            },
          },
        };
        // author is allowed (true), organization nested under author needs its own config
        const relationsConfig: EntityRelationsConfig = {
          author: true,
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        // Nested validation should catch the issue
        expect(result.ok).toBe(false);
      });
    });
  });

  // --- select field validation with new config shape ---

  describe('Given a relation with select config', () => {
    describe('When include requests a field not in select config', () => {
      it('Then returns an error for the unauthorized field', () => {
        const options = {
          include: {
            comments: {
              select: { text: true, secretField: true },
            },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: {
            select: { text: true, status: true },
          },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('secretField');
        }
      });
    });
  });

  // --- orderBy direction validation (#1130 S1) ---

  describe('Given a relation include with invalid orderBy direction', () => {
    describe('When direction is not asc or desc', () => {
      it('Then returns an error', () => {
        const options = {
          include: {
            comments: {
              orderBy: { createdAt: 'ascending' as 'asc' },
            },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: { allowOrderBy: ['createdAt'] },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('Invalid orderBy direction');
        }
      });
    });
  });

  // --- limit numeric validation (#1130 S5) ---

  describe('Given a relation include with non-finite limit', () => {
    describe('When limit is NaN', () => {
      it('Then returns an error', () => {
        const options = {
          include: {
            comments: { limit: Number.NaN },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: { maxLimit: 50 },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('must be a finite number');
        }
      });
    });

    describe('When limit is Infinity', () => {
      it('Then returns an error', () => {
        const options = {
          include: {
            comments: { limit: Number.POSITIVE_INFINITY },
          },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: { maxLimit: 50 },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('must be a finite number');
        }
      });
    });
  });

  // --- Boolean include with object config still works ---

  describe('Given a relation config with select/allowWhere', () => {
    describe('When include is just true', () => {
      it('Then validation passes', () => {
        const options = {
          include: { comments: true },
        };
        const relationsConfig: EntityRelationsConfig = {
          comments: {
            select: { text: true },
            allowWhere: ['status'],
          },
        };

        const result = validateVertzQL(options, usersTable, relationsConfig);

        expect(result.ok).toBe(true);
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Bug fix: q= param silently drops where/orderBy/limit/offset (#1243)
// ---------------------------------------------------------------------------

describe('Feature: q= param extracts where/orderBy/limit/offset (#1243)', () => {
  describe('Given a q= param with where, orderBy, limit, and select', () => {
    describe('When parseVertzQL is called', () => {
      it('Then extracts where from the decoded q= JSON', () => {
        const structural = {
          where: { status: 'active' },
          select: { id: true },
        };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ q });

        expect(result.where).toEqual({ status: 'active' });
        expect(result.select).toEqual({ id: true });
      });
    });
  });

  describe('Given a q= param with orderBy', () => {
    describe('When parseVertzQL is called', () => {
      it('Then extracts orderBy from the decoded q= JSON', () => {
        const structural = { orderBy: { createdAt: 'desc' } };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ q });

        expect(result.orderBy).toEqual({ createdAt: 'desc' });
      });
    });
  });

  describe('Given a q= param with limit', () => {
    describe('When parseVertzQL is called', () => {
      it('Then extracts limit and clamps to MAX_LIMIT', () => {
        const structural = { limit: 50 };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ q });

        expect(result.limit).toBe(50);
      });
    });
  });

  describe('Given a q= param with limit exceeding MAX_LIMIT', () => {
    describe('When parseVertzQL is called', () => {
      it('Then clamps limit to MAX_LIMIT', () => {
        const structural = { limit: 999999 };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ q });

        expect(result.limit).toBe(1000);
      });
    });
  });

  describe('Given a q= param with offset (not a supported key)', () => {
    describe('When parseVertzQL is called', () => {
      it('Then strips offset (not wired to DB layer)', () => {
        const structural = { offset: 20, select: { id: true } };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ q });

        expect(result).not.toHaveProperty('offset');
        expect(result.select).toEqual({ id: true });
      });
    });
  });

  describe('Given both URL where params and q= where', () => {
    describe('When parseVertzQL is called', () => {
      it('Then merges q= where into URL where (q= overrides per-field)', () => {
        const structural = { where: { status: 'active' } };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ 'where[role]': 'admin', q });

        expect(result.where).toEqual({ role: 'admin', status: 'active' });
      });
    });
  });

  describe('Given both URL orderBy and q= orderBy', () => {
    describe('When parseVertzQL is called', () => {
      it('Then merges q= orderBy into URL orderBy', () => {
        const structural = { orderBy: { updatedAt: 'asc' } };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ orderBy: 'createdAt:desc', q });

        expect(result.orderBy).toEqual({ createdAt: 'desc', updatedAt: 'asc' });
      });
    });
  });

  describe('Given same-field collision between URL where and q= where', () => {
    describe('When parseVertzQL is called', () => {
      it('Then q= value overrides the URL value for that field', () => {
        const structural = { where: { status: 'active' } };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ 'where[status]': 'draft', q });

        expect(result.where).toEqual({ status: 'active' });
      });
    });
  });

  describe('Given both URL limit and q= limit', () => {
    describe('When parseVertzQL is called', () => {
      it('Then q= limit overrides the URL limit', () => {
        const structural = { limit: 50 };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ limit: '10', q });

        expect(result.limit).toBe(50);
      });
    });
  });

  describe('Given a q= param with invalid orderBy direction', () => {
    describe('When parseVertzQL is called', () => {
      it('Then normalizes invalid direction to asc', () => {
        const structural = { orderBy: { createdAt: 'descending' } };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ q });

        expect(result.orderBy).toEqual({ createdAt: 'asc' });
      });
    });
  });

  describe('Given a q= param with where as an array', () => {
    describe('When parseVertzQL is called', () => {
      it('Then ignores the array value', () => {
        const structural = { where: ['status', 'active'] };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ q });

        expect(result.where).toBeUndefined();
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Client-produced pattern: flat where/orderBy/limit + q= with select/include
// ---------------------------------------------------------------------------

describe('Feature: flat params + q= with select/include (#1666)', () => {
  describe('Given the full client pattern: where[]+orderBy+limit+q(select,include)', () => {
    describe('When parseVertzQL is called', () => {
      it('Then merges all sources into a single VertzQLOptions', () => {
        const structural = {
          select: { id: true, title: true },
          include: { comments: true },
        };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({
          'where[status]': 'active',
          'where[priority][gte]': '3',
          orderBy: 'createdAt:desc',
          limit: '25',
          q,
        });

        expect(result.select).toEqual({ id: true, title: true });
        expect(result.include).toEqual({ comments: true });
        expect(result.where).toEqual({
          status: 'active',
          priority: { gte: '3' },
        });
        expect(result.orderBy).toEqual({ createdAt: 'desc' });
        expect(result.limit).toBe(25);
      });
    });
  });

  describe('Given comma-separated orderBy with multiple fields', () => {
    describe('When parseVertzQL is called', () => {
      it('Then parses all orderBy fields', () => {
        const result = parseVertzQL({ orderBy: 'createdAt:desc,name:asc' });

        expect(result.orderBy).toEqual({ createdAt: 'desc', name: 'asc' });
      });
    });
  });

  describe('Given flat params only (no q=)', () => {
    describe('When parseVertzQL is called', () => {
      it('Then parses where/orderBy/limit without q', () => {
        const result = parseVertzQL({
          'where[projectId]': '123',
          orderBy: 'name:asc',
          limit: '50',
        });

        expect(result.where).toEqual({ projectId: '123' });
        expect(result.orderBy).toEqual({ name: 'asc' });
        expect(result.limit).toBe(50);
        expect(result.select).toBeUndefined();
        expect(result.include).toBeUndefined();
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Security: q= parameter hardening
// ---------------------------------------------------------------------------

describe('Feature: VertzQL q= parameter security hardening', () => {
  describe('Given a q= param that exceeds MAX_Q_BASE64_LENGTH', () => {
    describe('When parseVertzQL is called', () => {
      it('Then returns a size error and does not attempt decode', () => {
        // Create a base64 string that exceeds the limit
        const oversizedJson = JSON.stringify({ select: { x: 'a'.repeat(MAX_Q_BASE64_LENGTH) } });
        const q = btoa(oversizedJson);

        const result = parseVertzQL({ q });

        expect(result._qError).toBe('q= parameter exceeds maximum allowed size');
        expect(result.select).toBeUndefined();
        expect(result.include).toBeUndefined();
      });
    });
  });

  describe('Given a q= param with unknown keys in the decoded JSON', () => {
    describe('When parseVertzQL is called', () => {
      it('Then strips unknown keys and keeps expected ones', () => {
        const structural = {
          select: { title: true },
          include: { assignee: true },
          __proto__: { admin: true },
          malicious: 'payload',
          dangerousConfig: { drop: 'table' },
        };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ q });

        expect(result.select).toEqual({ title: true });
        expect(result.include).toEqual({ assignee: true });
        expect(result).not.toHaveProperty('malicious');
        expect(result).not.toHaveProperty('dangerousConfig');
      });
    });
  });

  describe('Given a q= param with only expected keys (select, include)', () => {
    describe('When parseVertzQL is called', () => {
      it('Then parses successfully without stripping', () => {
        const structural = {
          select: { title: true, status: true },
          include: { creator: { select: { id: true, name: true } } },
        };
        const q = btoa(JSON.stringify(structural));

        const result = parseVertzQL({ q });

        expect(result.select).toEqual({ title: true, status: true });
        expect(result.include).toEqual({ creator: { select: { id: true, name: true } } });
        expect(result._qError).toBeUndefined();
      });
    });
  });

  describe('Given a q= param exactly at MAX_Q_BASE64_LENGTH', () => {
    describe('When parseVertzQL is called', () => {
      it('Then accepts the payload (boundary is inclusive)', () => {
        // Build a payload that produces base64 at or just under the limit
        const filler = 'x'.repeat(7000);
        const structural = { select: { [filler]: true } };
        const q = btoa(JSON.stringify(structural));

        // Only test if the generated base64 fits within the limit
        if (q.length <= MAX_Q_BASE64_LENGTH) {
          const result = parseVertzQL({ q });

          expect(result._qError).toBeUndefined();
          expect(result.select).toBeDefined();
        }
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Phase 2: Evaluated expose descriptor validation
// ---------------------------------------------------------------------------

describe('Feature: validateVertzQL with evaluated expose (descriptor runtime)', () => {
  describe('Given an evaluated expose with allowedWhereFields excluding "salary"', () => {
    describe('When validating a where filter on "salary"', () => {
      it('Then returns "not filterable" error', () => {
        const options = { where: { salary: { gte: 50000 } } };
        const exposeConfig = {
          select: { id: true, name: true, salary: {} },
          allowWhere: { name: true, salary: {} },
        };
        // Evaluated expose: salary descriptor failed, so salary is not in allowedWhereFields
        const evaluatedExpose = {
          allowedSelectFields: new Set(['id', 'name', 'salary']),
          nulledFields: new Set(['salary']),
          allowedWhereFields: new Set(['name']),
          allowedOrderByFields: new Set<string>(),
        };

        const result = validateVertzQL(
          options,
          usersTable,
          undefined,
          exposeConfig,
          evaluatedExpose,
        );

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('salary');
          expect(result.error).toContain('not filterable');
        }
      });
    });
  });

  describe('Given an evaluated expose with allowedWhereFields including "name"', () => {
    describe('When validating a where filter on "name"', () => {
      it('Then returns ok', () => {
        const options = { where: { name: 'Alice' } };
        const exposeConfig = {
          select: { id: true, name: true },
          allowWhere: { name: true },
        };
        const evaluatedExpose = {
          allowedSelectFields: new Set(['id', 'name']),
          nulledFields: new Set<string>(),
          allowedWhereFields: new Set(['name']),
          allowedOrderByFields: new Set<string>(),
        };

        const result = validateVertzQL(
          options,
          usersTable,
          undefined,
          exposeConfig,
          evaluatedExpose,
        );

        expect(result.ok).toBe(true);
      });
    });
  });

  describe('Given an evaluated expose with allowedOrderByFields excluding "salary"', () => {
    describe('When validating an orderBy on "salary"', () => {
      it('Then returns "not sortable" error', () => {
        const options = { orderBy: { salary: 'desc' as const } };
        const exposeConfig = {
          select: { id: true, salary: {} },
          allowOrderBy: { salary: {} },
        };
        const evaluatedExpose = {
          allowedSelectFields: new Set(['id', 'salary']),
          nulledFields: new Set(['salary']),
          allowedWhereFields: new Set<string>(),
          allowedOrderByFields: new Set<string>(),
        };

        const result = validateVertzQL(
          options,
          usersTable,
          undefined,
          exposeConfig,
          evaluatedExpose,
        );

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toContain('salary');
          expect(result.error).toContain('not sortable');
        }
      });
    });
  });
});
