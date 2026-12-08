/**
 * Custom entity actions must apply the same tenant scoping and entitlement
 * evaluation as the CRUD routes.
 */

import { describe, expect, it } from '@vertz/test';
import { d } from '@vertz/db';
import { s } from '@vertz/schema';
import { InMemoryClosureStore } from '../../auth/closure-store';
import { defineAccess } from '../../auth/define-access';
import { InMemoryRoleAssignmentStore } from '../../auth/role-assignment-store';
import { rules } from '../../auth/rules';
import { entity } from '../entity';
import { EntityRegistry } from '../entity-registry';
import { generateEntityRoutes } from '../route-generator';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const docsTable = d.table('docs', {
  id: d.uuid().primary(),
  tenantId: d.uuid(),
  title: d.text(),
});

const docsModel = d.model(docsTable);

/** Indirectly scoped: notes → projects → tenantId. */
const notesTable = d.table('notes', {
  id: d.uuid().primary(),
  projectId: d.uuid(),
  title: d.text(),
});

const notesModel = d.model(notesTable);

const TENANT_A = '00000000-0000-4000-8000-00000000000a';
const TENANT_B = '00000000-0000-4000-8000-00000000000b';
const DOC_OF_A = '00000000-0000-4000-8000-0000000000a1';
const DOC_OF_B = '00000000-0000-4000-8000-0000000000b1';
const PROJECT_OF_A = '00000000-0000-4000-8000-0000000000a2';
const PROJECT_OF_B = '00000000-0000-4000-8000-0000000000b2';

const docRows = [
  { id: DOC_OF_A, tenantId: TENANT_A, title: 'doc of A' },
  { id: DOC_OF_B, tenantId: TENANT_B, title: 'doc of B' },
];

const noteRows = [
  { id: DOC_OF_A, projectId: PROJECT_OF_A, title: 'note of A' },
  { id: DOC_OF_B, projectId: PROJECT_OF_B, title: 'note of B' },
];

function matches(row: Record<string, unknown>, where?: Record<string, unknown>): boolean {
  return Object.entries(where ?? {}).every(([key, value]) => {
    if (value !== null && typeof value === 'object' && 'in' in value) {
      return (value as { in: unknown[] }).in.includes(row[key]);
    }
    return row[key] === value;
  });
}

/** In-memory adapter that honours `where`, like the real database bridge. */
function createDb(rows: Record<string, unknown>[]) {
  return {
    async get(id: string | Record<string, string>, options?: { where?: Record<string, unknown> }) {
      const idWhere = typeof id === 'string' ? { id } : id;
      return rows.find((row) => matches(row, { ...options?.where, ...idWhere })) ?? null;
    },
    async list(options?: { where?: Record<string, unknown> }) {
      const data = rows.filter((row) => matches(row, options?.where));
      return { data, total: data.length };
    },
    async create(data: Record<string, unknown>) {
      return data;
    },
    async update(_id: string, data: Record<string, unknown>) {
      return data;
    },
    async delete() {
      return null;
    },
  };
}

const readTitle = {
  body: s.object({}),
  response: s.object({ title: s.string() }),
  handler: async (_input: unknown, _ctx: unknown, row: { title: string } | null) => ({
    title: row?.title ?? '',
  }),
};

type RouteOptions = Parameters<typeof generateEntityRoutes>[3];

function routesFor(
  access: Record<string, unknown>,
  options: RouteOptions = {},
  target: { name: string; model: unknown; rows: Record<string, unknown>[] } = {
    name: 'docs',
    model: docsModel,
    rows: docRows,
  },
) {
  const def = entity(target.name, {
    model: target.model,
    access: { get: rules.authenticated(), ...access },
    actions: { peek: readTitle },
  } as never);
  const db = createDb(target.rows);
  const registry = new EntityRegistry();
  registry.register(target.name, db as never);
  return generateEntityRoutes(def as never, registry, db as never, options);
}

async function call(
  routes: ReturnType<typeof routesFor>,
  path: string,
  request: { userId?: string; tenantId?: string; id?: string } = {},
) {
  const route = routes.find((r) => r.method === 'POST' && r.path === path);
  expect(route).toBeDefined();
  const response = (await route!.handler({
    userId: request.userId ?? 'user-1',
    tenantId: request.tenantId ?? TENANT_A,
    roles: [],
    params: { id: request.id ?? DOC_OF_A },
    body: {},
    query: {},
    headers: {},
  })) as Response;
  return { status: response.status, body: await response.json() };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Feature: custom entity actions respect tenant scoping', () => {
  describe('Given a tenant-scoped entity with a record-level action', () => {
    describe('When a tenant A user calls the action on a row of tenant B', () => {
      it('Then returns 404 and the handler does not see the row', async () => {
        const routes = routesFor({ peek: rules.authenticated() });

        const result = await call(routes, '/api/docs/:id/peek', { id: DOC_OF_B });

        expect(result.status).toBe(404);
        expect(JSON.stringify(result.body)).not.toContain('doc of B');
      });
    });
  });

  describe('Given a tenant-scoped entity with a record-level action', () => {
    describe('When a tenant A user calls the action on their own row', () => {
      it('Then the handler receives the row', async () => {
        const routes = routesFor({ peek: rules.authenticated() });

        const result = await call(routes, '/api/docs/:id/peek', { id: DOC_OF_A });

        expect(result.status).toBe(200);
        expect(result.body).toEqual({ title: 'doc of A' });
      });
    });
  });
});

describe('Feature: custom actions on indirectly scoped entities', () => {
  const tenantChain = {
    hops: [{ tableName: 'projects', foreignKey: 'projectId', targetColumn: 'id' }],
    tenantColumn: 'tenantId',
  };
  const queryParentIds = async (_table: string, where: Record<string, unknown>) =>
    where.tenantId === TENANT_A ? [PROJECT_OF_A] : [PROJECT_OF_B];
  const notes = { name: 'notes', model: notesModel, rows: noteRows };

  describe('Given notes scoped to the tenant through their project', () => {
    describe('When a tenant A user calls the action on a note of tenant B', () => {
      it('Then returns 404', async () => {
        const routes = routesFor(
          { peek: rules.authenticated() },
          { tenantChain, queryParentIds },
          notes,
        );

        const result = await call(routes, '/api/notes/:id/peek', { id: DOC_OF_B });

        expect(result.status).toBe(404);
      });
    });

    describe('When a tenant A user calls the action on a note of tenant A', () => {
      it('Then returns the note', async () => {
        const routes = routesFor(
          { peek: rules.authenticated() },
          { tenantChain, queryParentIds },
          notes,
        );

        const result = await call(routes, '/api/notes/:id/peek', { id: DOC_OF_A });

        expect(result.status).toBe(200);
        expect(result.body).toEqual({ title: 'note of A' });
      });
    });
  });
});

describe('Feature: custom entity actions evaluate entitlements', () => {
  const accessDef = defineAccess({
    entities: { workspace: { roles: ['owner', 'member'] } },
    entitlements: { 'workspace:peek': { roles: ['owner'] } },
  });

  async function routesWithRole(role: string | null) {
    const roleStore = new InMemoryRoleAssignmentStore();
    if (role) await roleStore.assign('user-1', 'workspace', TENANT_A, role);
    return routesFor(
      { peek: rules.entitlement('workspace:peek') },
      {
        accessConfig: {
          definition: accessDef,
          roleStore,
          closureStore: new InMemoryClosureStore(),
        },
        tenantResourceType: 'workspace',
      },
    );
  }

  describe('Given a record-level action guarded by rules.entitlement()', () => {
    describe('When the caller has a role that grants the entitlement', () => {
      it('Then returns 200', async () => {
        const routes = await routesWithRole('owner');

        const result = await call(routes, '/api/docs/:id/peek');

        expect(result.status).toBe(200);
      });
    });

    describe('When the caller lacks the entitlement', () => {
      it('Then returns 403', async () => {
        const routes = await routesWithRole('member');

        const result = await call(routes, '/api/docs/:id/peek');

        expect(result.status).toBe(403);
      });
    });
  });
});
