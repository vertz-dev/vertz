/**
 * A server with auth.access but no entities must still evaluate
 * rules.entitlement() on service actions.
 */

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, d } from '@vertz/db';
import { s } from '@vertz/schema';
import { authModels } from '../auth/auth-models';
import { InMemoryClosureStore } from '../auth/closure-store';
import { defineAccess } from '../auth/define-access';
import { InMemoryRoleAssignmentStore } from '../auth/role-assignment-store';
import { rules } from '../auth/rules';
import { TEST_PRIVATE_KEY, TEST_PUBLIC_KEY } from '../auth/__tests__/test-keys';
import type { AgentLike, AgentRunnerFn } from '../agent/types';
import { createServer, type ServerInstance } from '../create-server';
import { service } from '../service/service';

const workspacesTable = d.table('workspaces', { id: d.text().primary(), name: d.text() }).tenant();
const workspacesModel = d.model(workspacesTable);

const accessDef = defineAccess({
  entities: { workspace: { roles: ['owner', 'member'] } },
  entitlements: { 'workspace:report': { roles: ['owner'] } },
});

const reports = service('reports', {
  access: { run: rules.entitlement('workspace:report') },
  actions: {
    run: {
      body: s.object({}),
      response: s.object({ ok: s.boolean() }),
      handler: async () => ({ ok: true }),
    },
  },
});

const helper: AgentLike = {
  kind: 'agent',
  name: 'helper',
  access: { invoke: rules.entitlement('workspace:report') },
};

const agentRunner: AgentRunnerFn = async () => ({ status: 'complete', response: 'ok' });

function createSqliteDb() {
  const rawDb = new Database(':memory:');
  const queryFn = async <T>(sqlStr: string, params: readonly unknown[]) => {
    const sqliteSql = sqlStr.replace(/\$\d+/g, '?');
    const isRead = /^\s*SELECT/i.test(sqliteSql) || /RETURNING/i.test(sqliteSql);
    const stmt = rawDb.prepare(sqliteSql);
    if (isRead) {
      const rows = stmt.all(...(params as unknown[])) as T[];
      return { rows, rowCount: rows.length };
    }
    const info = stmt.run(...(params as unknown[]));
    return { rows: [] as T[], rowCount: info.changes };
  };
  const d1 = {
    prepare: () => {
      throw new Error('stub');
    },
  } as unknown as import('@vertz/db').D1Database;
  return {
    db: createDb({
      models: { ...authModels, workspaces: workspacesModel },
      dialect: 'sqlite',
      d1,
      _queryFn: queryFn,
    }),
    rawDb,
  };
}

function authRequest(path: string, body: Record<string, unknown>, cookies = ''): Request {
  return new Request(`http://localhost/api/auth${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost',
      'X-VTZ-Request': '1',
      ...(cookies ? { Cookie: cookies } : {}),
    },
    body: JSON.stringify(body),
  });
}

function cookiesOf(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
}

describe('Feature: service entitlements on a server without entities', () => {
  let server: ServerInstance;
  let rawDb: Database.Database;
  let roleStore: InMemoryRoleAssignmentStore;

  beforeEach(async () => {
    const sqlite = createSqliteDb();
    rawDb = sqlite.rawDb;
    roleStore = new InMemoryRoleAssignmentStore();
    server = createServer({
      services: [reports],
      agents: [helper],
      agentRunner,
      db: sqlite.db,
      auth: {
        session: { strategy: 'jwt', ttl: '60s', refreshTtl: '7d' },
        emailPassword: { enabled: true },
        privateKey: TEST_PRIVATE_KEY,
        publicKey: TEST_PUBLIC_KEY,
        isProduction: false,
        access: { definition: accessDef, roleStore, closureStore: new InMemoryClosureStore() },
        tenant: { verifyMembership: async () => true },
      },
    });
    await server.initialize();
  });

  afterEach(() => {
    server.auth.dispose();
    rawDb.close();
  });

  async function sessionAs(role: string) {
    const signup = await server.auth.handler(
      authRequest('/signup', { email: 'erin@example.com', password: 'Password123!' }),
    );
    const { user } = (await signup.json()) as { user: { id: string } };
    await roleStore.assign(user.id, 'workspace', 'ws-1', role);
    const switched = await server.auth.handler(
      authRequest('/switch-tenant', { tenantId: 'ws-1' }, cookiesOf(signup)),
    );
    return cookiesOf(switched);
  }

  async function invokeHelperAs(role: string) {
    return server.requestHandler(
      new Request('http://localhost/api/agents/helper/invoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: await sessionAs(role) },
        body: JSON.stringify({ message: 'hi' }),
      }),
    );
  }

  async function runReportAs(role: string) {
    const signup = await server.auth.handler(
      authRequest('/signup', { email: 'erin@example.com', password: 'Password123!' }),
    );
    const { user } = (await signup.json()) as { user: { id: string } };
    await roleStore.assign(user.id, 'workspace', 'ws-1', role);
    const switched = await server.auth.handler(
      authRequest('/switch-tenant', { tenantId: 'ws-1' }, cookiesOf(signup)),
    );
    return server.requestHandler(
      new Request('http://localhost/api/reports/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookiesOf(switched) },
        body: '{}',
      }),
    );
  }

  describe('Given a service action guarded by rules.entitlement()', () => {
    describe('When the caller has a role that grants it', () => {
      it('Then returns 200', async () => {
        const res = await runReportAs('owner');

        expect(res.status).toBe(200);
      });
    });

    describe('When the caller has a role that does not grant it', () => {
      it('Then returns 403', async () => {
        const res = await runReportAs('member');

        expect(res.status).toBe(403);
      });
    });
  });

  describe('Given an agent whose invoke access is rules.entitlement()', () => {
    describe('When the caller has a role that grants it', () => {
      it('Then returns 200', async () => {
        const res = await invokeHelperAs('owner');

        expect(res.status).toBe(200);
      });
    });

    describe('When the caller has a role that does not grant it', () => {
      it('Then returns 403', async () => {
        const res = await invokeHelperAs('member');

        expect(res.status).toBe(403);
      });
    });
  });
});

describe('Feature: auto-wired access stores on a server without entities', () => {
  let server: ServerInstance;
  let rawDb: Database.Database;

  beforeEach(async () => {
    const sqlite = createSqliteDb();
    rawDb = sqlite.rawDb;
    server = createServer({
      services: [reports],
      db: sqlite.db,
      auth: {
        session: { strategy: 'jwt', ttl: '60s', refreshTtl: '7d' },
        emailPassword: { enabled: true },
        privateKey: TEST_PRIVATE_KEY,
        publicKey: TEST_PUBLIC_KEY,
        isProduction: false,
        access: { definition: accessDef },
      },
    });
    await server.initialize();
  });

  afterEach(() => {
    server.auth.dispose();
    rawDb.close();
  });

  describe('Given auth.access without explicit stores or tenant config', () => {
    describe('When an owner stored in the database switches tenant and runs the report', () => {
      it('Then auth and the service share the database stores and return 200', async () => {
        const signup = await server.auth.handler(
          authRequest('/signup', { email: 'finn@example.com', password: 'Password123!' }),
        );
        const { user } = (await signup.json()) as { user: { id: string } };
        rawDb
          .prepare(
            `INSERT INTO auth_role_assignments
               (id, user_id, resource_type, resource_id, role, created_at)
             VALUES ('ra-1', ?, 'workspace', 'ws-1', 'owner', ?)`,
          )
          .run(user.id, new Date().toISOString());

        const switched = await server.auth.handler(
          authRequest('/switch-tenant', { tenantId: 'ws-1' }, cookiesOf(signup)),
        );
        expect(switched.status).toBe(200);

        const res = await server.requestHandler(
          new Request('http://localhost/api/reports/run', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookiesOf(switched) },
            body: '{}',
          }),
        );
        expect(res.status).toBe(200);
      });
    });

    describe('When the owner lists their tenants', () => {
      it('Then returns the tenant even though no tenant entity is registered', async () => {
        const signup = await server.auth.handler(
          authRequest('/signup', { email: 'gale@example.com', password: 'Password123!' }),
        );
        const { user } = (await signup.json()) as { user: { id: string } };
        rawDb
          .prepare(
            `INSERT INTO auth_role_assignments
               (id, user_id, resource_type, resource_id, role, created_at)
             VALUES ('ra-2', ?, 'workspace', 'ws-1', 'owner', ?)`,
          )
          .run(user.id, new Date().toISOString());

        const res = await server.auth.handler(
          new Request('http://localhost/api/auth/tenants', {
            headers: { Cookie: cookiesOf(signup) },
          }),
        );

        expect(res.status).toBe(200);
        const body = (await res.json()) as { tenants: { id: string }[] };
        expect(body.tenants.map((t) => t.id)).toEqual(['ws-1']);
      });
    });
  });
});

describe('Feature: multi-level tenants on a server without entities', () => {
  const orgsTable = d.table('organizations', { id: d.text().primary(), name: d.text() }).tenant();
  const teamsTable = d
    .table('teams', { id: d.text().primary(), organizationId: d.text(), name: d.text() })
    .tenant();
  const orgsModel = d.model(orgsTable);
  const teamsModel = d.model(teamsTable, {
    organization: d.ref.one(() => orgsTable, 'organizationId'),
  });

  let server: ServerInstance;
  let rawDb: Database.Database;

  beforeEach(async () => {
    rawDb = new Database(':memory:');
    const queryFn = async <T>(sqlStr: string, params: readonly unknown[]) => {
      const stmt = rawDb.prepare(sqlStr.replace(/\$\d+/g, '?'));
      if (/^\s*SELECT/i.test(sqlStr) || /RETURNING/i.test(sqlStr)) {
        const rows = stmt.all(...(params as unknown[])) as T[];
        return { rows, rowCount: rows.length };
      }
      const info = stmt.run(...(params as unknown[]));
      return { rows: [] as T[], rowCount: info.changes };
    };
    server = createServer({
      services: [reports],
      db: createDb({
        models: { ...authModels, organizations: orgsModel, teams: teamsModel },
        dialect: 'sqlite',
        d1: {} as import('@vertz/db').D1Database,
        _queryFn: queryFn,
      }),
      auth: {
        session: { strategy: 'jwt', ttl: '60s', refreshTtl: '7d' },
        emailPassword: { enabled: true },
        privateKey: TEST_PRIVATE_KEY,
        publicKey: TEST_PUBLIC_KEY,
        isProduction: false,
        tenant: { verifyMembership: async () => true },
      },
    });
    await server.initialize();
  });

  afterEach(() => {
    server.auth.dispose();
    rawDb.close();
  });

  describe('Given no tenant table is registered as an entity', () => {
    describe('When switching tenant without a tenant level', () => {
      it('Then returns 400 TENANT_NOT_FOUND instead of failing', async () => {
        const signup = await server.auth.handler(
          authRequest('/signup', { email: 'hale@example.com', password: 'Password123!' }),
        );

        const res = await server.auth.handler(
          authRequest('/switch-tenant', { tenantId: 'org-1' }, cookiesOf(signup)),
        );

        expect(res.status).toBe(400);
        const body = (await res.json()) as { error: { code: string } };
        expect(body.error.code).toBe('TENANT_NOT_FOUND');
      });
    });
  });
});
