import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, d } from '@vertz/db';
import { s as schema } from '@vertz/schema';
import { createServer, type ServerInstance } from '../../create-server';
import { entity } from '../../entity/entity';
import { authModels } from '../auth-models';
import { rules } from '../rules';
import { TEST_PRIVATE_KEY, TEST_PUBLIC_KEY } from './test-keys';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const tasksTable = d.table('tasks', {
  id: d.uuid().primary(),
  title: d.text(),
  tenantId: d.text(),
});

const tasksModel = d.model(tasksTable);

const tasksEntity = entity('tasks', {
  model: tasksModel,
  access: {
    list: rules.authenticated(),
    get: rules.authenticated(),
    create: rules.authenticated(),
    update: rules.authenticated(),
    delete: false,
    peek: rules.authenticated(),
    lookup: rules.authenticated(),
    rename: rules.authenticated(),
  },
  actions: {
    lookup: {
      method: 'POST',
      path: 'lookup',
      body: schema.object({ id: schema.string() }),
      response: schema.object({ found: schema.boolean() }),
      handler: async (input, ctx) => ({ found: (await ctx.entity.get(input.id)) !== null }),
    },
    rename: {
      method: 'POST',
      path: 'rename',
      body: schema.object({ id: schema.string(), title: schema.string() }),
      response: schema.object({ ok: schema.boolean() }),
      handler: async (input, ctx) => {
        await ctx.entity.update(input.id, { title: input.title });
        return { ok: true };
      },
    },
    peek: {
      body: schema.object({}),
      response: schema.object({ title: schema.string() }),
      handler: async (_input, _ctx, row) => ({ title: row?.title ?? '' }),
    },
  },
});

/** Composite key that includes the tenant column. */
const pagesTable = d.table(
  'pages',
  { tenantId: d.text(), slug: d.text(), body: d.text() },
  { primaryKey: ['tenantId', 'slug'] },
);

const pagesModel = d.model(pagesTable);

const pagesEntity = entity('pages', {
  model: pagesModel,
  access: {
    get: rules.authenticated(),
    update: rules.authenticated(),
    delete: rules.authenticated(),
  },
});

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

function createSqliteDb() {
  const rawDb = new Database(':memory:');
  const queryFn = async <T>(sqlStr: string, params: readonly unknown[]) => {
    const sqliteSql = sqlStr.replace(/\$\d+/g, '?');
    const trimmed = sqliteSql.trim();
    const isSelect = /^\s*SELECT/i.test(trimmed);
    const hasReturning = /RETURNING/i.test(trimmed);
    if (isSelect || hasReturning) {
      const stmt = rawDb.prepare(sqliteSql);
      const rows = stmt.all(...(params as unknown[])) as T[];
      return { rows, rowCount: rows.length };
    }
    const stmt = rawDb.prepare(sqliteSql);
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
      models: { ...authModels, tasks: tasksModel, pages: pagesModel },
      dialect: 'sqlite',
      d1,
      _queryFn: queryFn,
    }),
    rawDb,
  };
}

function createTasksTable(rawDb: Database.Database) {
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      tenant_id TEXT NOT NULL
    )
  `);
}

function createPagesTable(rawDb: Database.Database) {
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS pages (
      tenant_id TEXT NOT NULL,
      slug TEXT NOT NULL,
      body TEXT NOT NULL,
      PRIMARY KEY (tenant_id, slug)
    )
  `);
  rawDb.exec(`INSERT INTO pages (tenant_id, slug, body) VALUES ('tenant-a', 'home', 'A home')`);
  rawDb.exec(`INSERT INTO pages (tenant_id, slug, body) VALUES ('tenant-b', 'secret', 'B only')`);
}

function seedTasks(rawDb: Database.Database) {
  rawDb.exec(`INSERT INTO tasks (id, title, tenant_id) VALUES ('1', 'Task A', 'tenant-a')`);
  rawDb.exec(`INSERT INTO tasks (id, title, tenant_id) VALUES ('2', 'Task B', 'tenant-b')`);
}

// ---------------------------------------------------------------------------
// Request helpers
// ---------------------------------------------------------------------------

function makeAuthRequest(
  method: string,
  path: string,
  body?: Record<string, unknown>,
  cookies = '',
): Request {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Origin: 'http://localhost',
    'X-VTZ-Request': '1',
  };
  if (cookies) {
    headers.Cookie = cookies;
  }
  return new Request(`http://localhost/api/auth${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

function makeEntityRequest(
  method: string,
  path: string,
  cookies = '',
  body?: Record<string, unknown>,
): Request {
  const headers: Record<string, string> = {};
  if (body) {
    headers['Content-Type'] = 'application/json';
  }
  if (cookies) {
    headers.Cookie = cookies;
  }
  return new Request(`http://localhost/api${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

function getCookies(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('createServer auto-wires auth session into entity context', () => {
  let server: ServerInstance;
  let rawDb: Database.Database;

  beforeEach(async () => {
    const sqlite = createSqliteDb();
    rawDb = sqlite.rawDb;

    server = createServer({
      entities: [tasksEntity, pagesEntity],
      db: sqlite.db,
      auth: {
        session: { strategy: 'jwt', ttl: '60s', refreshTtl: '7d' },
        emailPassword: { enabled: true },
        privateKey: TEST_PRIVATE_KEY,
        publicKey: TEST_PUBLIC_KEY,
        isProduction: false,
        tenant: {
          verifyMembership: async (_userId: string, tenantId: string) => {
            return tenantId === 'tenant-a' || tenantId === 'tenant-b';
          },
        },
      },
    });

    await server.initialize();
    createTasksTable(rawDb);
    seedTasks(rawDb);
    createPagesTable(rawDb);
  });

  afterEach(() => {
    server.auth.dispose();
    rawDb.close();
  });

  describe('Given a request with no session', () => {
    it('returns 403 for authenticated-only entity endpoint', async () => {
      const res = await server.requestHandler(makeEntityRequest('GET', '/tasks'));
      expect(res.status).toBe(403);
    });
  });

  describe('Given a valid session (signed-up user)', () => {
    it('provides ctx.userId to entity handlers — returns 200', async () => {
      // Sign up a user via auth handler
      const signupRes = await server.auth.handler(
        makeAuthRequest('POST', '/signup', {
          email: 'alice@example.com',
          password: 'Password123!',
        }),
      );
      expect(signupRes.status).toBe(201);
      const cookies = getCookies(signupRes);

      // Entity list should succeed (user is authenticated)
      const res = await server.requestHandler(makeEntityRequest('GET', '/tasks', cookies));
      expect(res.status).toBe(200);
    });
  });

  describe('Given a session with tenantId (after switch-tenant)', () => {
    it('provides ctx.tenantId to entity handlers — tenant filter applies', async () => {
      // Sign up
      const signupRes = await server.auth.handler(
        makeAuthRequest('POST', '/signup', {
          email: 'bob@example.com',
          password: 'Password123!',
        }),
      );
      const signupCookies = getCookies(signupRes);

      // Switch tenant
      const switchRes = await server.auth.handler(
        makeAuthRequest('POST', '/switch-tenant', { tenantId: 'tenant-a' }, signupCookies),
      );
      expect(switchRes.status).toBe(200);
      const tenantCookies = getCookies(switchRes);

      // Entity list should filter by tenant-a
      const res = await server.requestHandler(makeEntityRequest('GET', '/tasks', tenantCookies));
      expect(res.status).toBe(200);
      const body = await res.json();
      // Only task from tenant-a should be returned
      expect(body.items).toHaveLength(1);
      expect(body.items[0].title).toBe('Task A');
    });
  });

  describe('Given a session with tenantId for entity creation', () => {
    it('auto-sets tenantId on created entity', async () => {
      // Sign up
      const signupRes = await server.auth.handler(
        makeAuthRequest('POST', '/signup', {
          email: 'charlie@example.com',
          password: 'Password123!',
        }),
      );
      const signupCookies = getCookies(signupRes);

      // Switch tenant
      const switchRes = await server.auth.handler(
        makeAuthRequest('POST', '/switch-tenant', { tenantId: 'tenant-a' }, signupCookies),
      );
      const tenantCookies = getCookies(switchRes);

      // Create entity
      const res = await server.requestHandler(
        makeEntityRequest('POST', '/tasks', tenantCookies, { title: 'New Task' }),
      );
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body.tenantId).toBe('tenant-a');
    });
  });

  describe('Given a session scoped to tenant-a', () => {
    async function tenantACookies() {
      const signupRes = await server.auth.handler(
        makeAuthRequest('POST', '/signup', { email: 'dana@example.com', password: 'Password123!' }),
      );
      const switchRes = await server.auth.handler(
        makeAuthRequest('POST', '/switch-tenant', { tenantId: 'tenant-a' }, getCookies(signupRes)),
      );
      return getCookies(switchRes);
    }

    describe('When calling a custom action on a task of tenant-b', () => {
      it('Then returns 404 without exposing the task', async () => {
        const cookies = await tenantACookies();

        const res = await server.requestHandler(
          makeEntityRequest('POST', '/tasks/2/peek', cookies, {}),
        );

        expect(res.status).toBe(404);
        expect(await res.text()).not.toContain('Task B');
      });
    });

    describe('When calling a custom action on a task of tenant-a', () => {
      it('Then the handler receives the task', async () => {
        const cookies = await tenantACookies();

        const res = await server.requestHandler(
          makeEntityRequest('POST', '/tasks/1/peek', cookies, {}),
        );

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ title: 'Task A' });
      });
    });

    describe('When an action handler reads a task of tenant-b through ctx.entity', () => {
      it('Then the handler sees null', async () => {
        const cookies = await tenantACookies();

        const res = await server.requestHandler(
          makeEntityRequest('POST', '/tasks/lookup', cookies, { id: '2' }),
        );

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ found: false });
      });
    });

    describe('When an action handler updates a task of tenant-b through ctx.entity', () => {
      it('Then the client gets 404 and the task is unchanged', async () => {
        const cookies = await tenantACookies();

        const res = await server.requestHandler(
          makeEntityRequest('POST', '/tasks/rename', cookies, { id: '2', title: 'pwned' }),
        );

        expect(res.status).toBe(404);
        const row = rawDb.prepare(`SELECT title FROM tasks WHERE id = '2'`).get() as {
          title: string;
        };
        expect(row.title).toBe('Task B');
      });
    });

    describe('When the composite key in the URL names tenant-a', () => {
      it('Then GET returns the row', async () => {
        const cookies = await tenantACookies();

        const res = await server.requestHandler(
          makeEntityRequest('GET', '/pages/tenant-a/home', cookies),
        );

        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ slug: 'home', body: 'A home' });
      });

      it('Then PATCH updates the row', async () => {
        const cookies = await tenantACookies();

        const res = await server.requestHandler(
          makeEntityRequest('PATCH', '/pages/tenant-a/home', cookies, { body: 'edited' }),
        );

        expect(res.status).toBe(200);
        const row = rawDb.prepare(`SELECT body FROM pages WHERE slug = 'home'`).get() as {
          body: string;
        };
        expect(row.body).toBe('edited');
      });

      it('Then DELETE removes the row', async () => {
        const cookies = await tenantACookies();

        const res = await server.requestHandler(
          makeEntityRequest('DELETE', '/pages/tenant-a/home', cookies),
        );

        expect(res.status).toBe(204);
        expect(rawDb.prepare(`SELECT 1 FROM pages WHERE slug = 'home'`).get()).toBeUndefined();
      });
    });

    describe('When the composite key in the URL names tenant-b', () => {
      it('Then GET returns 404 without exposing the row', async () => {
        const cookies = await tenantACookies();

        const res = await server.requestHandler(
          makeEntityRequest('GET', '/pages/tenant-b/secret', cookies),
        );

        expect(res.status).toBe(404);
        expect(await res.text()).not.toContain('B only');
      });

      it('Then PATCH returns 404 and leaves the row unchanged', async () => {
        const cookies = await tenantACookies();

        const res = await server.requestHandler(
          makeEntityRequest('PATCH', '/pages/tenant-b/secret', cookies, { body: 'pwned' }),
        );

        expect(res.status).toBe(404);
        const row = rawDb.prepare(`SELECT body FROM pages WHERE slug = 'secret'`).get() as {
          body: string;
        };
        expect(row.body).toBe('B only');
      });
    });
  });
});
