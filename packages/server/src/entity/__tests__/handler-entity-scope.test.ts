/**
 * ctx.entity / ctx.entities inside entity actions and service handlers apply the
 * caller's tenant scope, through the real route generators.
 */

import { describe, expect, it } from '@vertz/test';
import { d } from '@vertz/db';
import { s } from '@vertz/schema';
import { rules } from '../../auth/rules';
import { generateServiceRoutes } from '../../service/route-generator';
import { service } from '../../service/service';
import { entity } from '../entity';
import { EntityRegistry } from '../entity-registry';
import { generateEntityRoutes } from '../route-generator';

const docsModel = d.model(
  d.table('docs', { id: d.text().primary(), tenantId: d.text(), title: d.text() }),
);

type Row = Record<string, unknown>;

function createDb() {
  const rows: Row[] = [
    { id: 'a1', tenantId: 'tenant-a', title: 'A doc' },
    { id: 'b1', tenantId: 'tenant-b', title: 'B doc' },
  ];
  const matches = (row: Row, where?: Row) =>
    Object.entries(where ?? {}).every(([k, v]) => row[k] === v);
  return {
    async get(id: string, options?: { where?: Row }) {
      return rows.find((r) => r.id === id && matches(r, options?.where)) ?? null;
    },
    async list(options?: { where?: Row }) {
      const data = rows.filter((r) => matches(r, options?.where));
      return { data, total: data.length };
    },
    async create(data: Row) {
      return data;
    },
    async update(_id: string, data: Row) {
      return data;
    },
    async delete() {
      return null;
    },
  };
}

const docs = entity('docs', {
  model: docsModel,
  access: { peekOther: rules.authenticated() },
  actions: {
    peekOther: {
      method: 'POST',
      path: 'peek-other',
      body: s.object({ id: s.string() }),
      response: s.object({ found: s.boolean() }),
      handler: async (input, ctx) => ({ found: (await ctx.entity.get(input.id)) !== null }),
    },
  },
});

const reports = service('reports', {
  inject: { docs },
  access: { titles: rules.authenticated() },
  actions: {
    titles: {
      body: s.object({}),
      response: s.object({ titles: s.array(s.string()) }),
      handler: async (_input, ctx) => {
        const result = await ctx.entities.docs.list();
        return { titles: result.items.map((row) => String((row as Row).title)) };
      },
    },
  },
});

function setup() {
  const registry = new EntityRegistry();
  const db = createDb();
  registry.register('docs', db as never);
  const entityRoutes = generateEntityRoutes(docs as never, registry, db as never);
  const serviceRoutes = generateServiceRoutes(reports, registry);
  return [...entityRoutes, ...serviceRoutes];
}

async function post(path: string, body: Row) {
  const route = setup().find((r) => r.method === 'POST' && r.path === path);
  expect(route).toBeDefined();
  const response = (await route!.handler({
    userId: 'user-1',
    tenantId: 'tenant-a',
    roles: [],
    params: {},
    body,
    query: {},
    headers: {},
  })) as Response;
  expect(response.status).toBe(200);
  return response.json();
}

describe('Feature: service handlers pass the full caller to ctx.entities', () => {
  describe('Given a caller at a nested tenant level', () => {
    describe('When a service handler touches ctx.entities.docs', () => {
      it('Then the scoped ops receive the tenant level', async () => {
        const registry = new EntityRegistry();
        const db = createDb();
        registry.register('docs', db as never);
        let captured: unknown = null;
        registry.registerScoped('docs', (caller) => {
          captured = caller;
          return { list: async () => ({ items: [] }) } as never;
        });
        const route = generateServiceRoutes(reports, registry).find(
          (r) => r.path === '/api/reports/titles',
        );

        await route!.handler({
          userId: 'user-1',
          tenantId: 'proj-1',
          tenantLevel: 'project',
          roles: [],
          params: {},
          body: {},
          query: {},
          headers: {},
        });

        expect(captured).toEqual({ userId: 'user-1', tenantId: 'proj-1', tenantLevel: 'project' });
      });
    });
  });
});

describe('Feature: handler entity operations are tenant-scoped', () => {
  describe('Given an entity action that reads ctx.entity.get(id)', () => {
    describe('When a tenant A caller asks for a row of tenant B', () => {
      it('Then the handler sees null', async () => {
        expect(await post('/api/docs/peek-other', { id: 'b1' })).toEqual({ found: false });
      });
    });
  });

  describe('Given a service handler that lists ctx.entities.docs', () => {
    describe('When a tenant A caller runs it', () => {
      it('Then it only sees rows of tenant A', async () => {
        expect(await post('/api/reports/titles', {})).toEqual({ titles: ['A doc'] });
      });
    });
  });
});
