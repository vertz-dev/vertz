/**
 * Filters sent by the client in `where` must narrow a list, never replace the
 * row-level conditions from the entity's access rules.
 */

import { describe, expect, it } from '@vertz/test';
import { d } from '@vertz/db';
import { rules } from '../../auth/rules';
import { mergeWhere } from '../crud-pipeline';
import { entity } from '../entity';
import { EntityRegistry } from '../entity-registry';
import { generateEntityRoutes } from '../route-generator';

const postsTable = d.table('posts', {
  id: d.uuid().primary(),
  createdBy: d.text(),
  title: d.text(),
});

const postsModel = d.model(postsTable);

const rows = [
  { id: '00000000-0000-4000-8000-000000000001', createdBy: 'me', title: 'mine' },
  { id: '00000000-0000-4000-8000-000000000002', createdBy: 'victim', title: 'theirs' },
];

type Where = Record<string, unknown>;

function matches(row: Record<string, unknown>, where: Where | undefined): boolean {
  return Object.entries(where ?? {}).every(([key, value]) => {
    if (key === 'AND') return (value as Where[]).every((w) => matches(row, w));
    if (value !== null && typeof value === 'object') {
      const op = value as { ne?: unknown; eq?: unknown };
      if ('ne' in op) return row[key] !== op.ne;
      if ('eq' in op) return row[key] === op.eq;
    }
    return row[key] === value;
  });
}

/** In-memory adapter that honours `where` (including AND), like the real database bridge. */
const db = {
  async get() {
    return null;
  },
  async list(options?: { where?: Where }) {
    const data = rows.filter((row) => matches(row, options?.where));
    return { data, total: data.length };
  },
  async create(data: Where) {
    return data;
  },
  async update(_id: string, data: Where) {
    return data;
  },
  async delete() {
    return null;
  },
};

async function listAs(userId: string, query: Record<string, string>) {
  const def = entity('posts', {
    model: postsModel,
    access: { list: rules.where({ createdBy: rules.user.id }) },
  });
  const registry = new EntityRegistry();
  registry.register('posts', db as never);
  const routes = generateEntityRoutes(def as never, registry, db as never);
  const route = routes.find((r) => r.method === 'GET' && r.path === '/api/posts');
  expect(route).toBeDefined();
  const response = (await route!.handler({
    userId,
    tenantId: null,
    roles: [],
    params: {},
    query,
    headers: {},
  })) as Response;
  const body = (await response.json()) as { items: { title: string }[] };
  return body.items.map((item) => item.title);
}

describe('Feature: client where filters cannot widen list access', () => {
  describe('Given list access rules.where({ createdBy: rules.user.id })', () => {
    describe('When the client filters on createdBy = another user', () => {
      it('Then returns no rows', async () => {
        expect(await listAs('me', { 'where[createdBy]': 'victim' })).toEqual([]);
      });
    });

    describe('When the client filters on createdBy != itself', () => {
      it('Then returns no rows', async () => {
        expect(await listAs('me', { 'where[createdBy][ne]': 'me' })).toEqual([]);
      });
    });

    describe('When the client filters on another column', () => {
      it('Then returns only its own matching rows', async () => {
        expect(await listAs('me', { 'where[title]': 'mine' })).toEqual(['mine']);
      });
    });
  });
});

describe('mergeWhere()', () => {
  describe('Given an access condition and an indirect tenant filter on the same column', () => {
    it('Then requires both instead of letting the second replace the first', () => {
      const merged = mergeWhere({ projectId: 'p1' }, { projectId: { in: ['p1', 'p2'] } });

      expect(merged).toEqual({ AND: [{ projectId: 'p1' }, { projectId: { in: ['p1', 'p2'] } }] });
    });
  });

  describe('Given clauses on different columns', () => {
    it('Then spreads them into one clause', () => {
      expect(mergeWhere({ tenantId: 't1' }, { title: 'x' })).toEqual({
        tenantId: 't1',
        title: 'x',
      });
    });
  });

  describe('Given an empty or missing side', () => {
    it('Then returns the other side', () => {
      expect(mergeWhere(undefined, { a: 1 })).toEqual({ a: 1 });
      expect(mergeWhere({ a: 1 }, null)).toEqual({ a: 1 });
      expect(mergeWhere({}, undefined)).toBeUndefined();
    });
  });
});
