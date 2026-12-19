import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import {
  createDb,
  createSnapshot,
  d,
  defaultPostgresDialect,
  defaultSqliteDialect,
  type MigrationQueryFn,
  type SchemaSnapshot,
} from '@vertz/db';
import {
  createConnection,
  type DbConnection,
  type DbSyncContext,
} from '../../commands/load-db-context';
import { createDbSyncer, planSchemaSync, syncSchema } from '../db-sync';

function tasksSchema(extra: 'none' | 'notes' = 'none'): SchemaSnapshot {
  const columns = {
    id: d.uuid().primary(),
    title: d.text(),
    ...(extra === 'notes' ? { notes: d.text().nullable() } : {}),
  };
  return createSnapshot([d.table('tasks', columns)]);
}

describe('Feature: vertz dev database schema sync', () => {
  let dir: string;
  let connection: DbConnection;

  function sqliteContext(currentSnapshot: SchemaSnapshot): DbSyncContext {
    return {
      dialectName: 'sqlite',
      dialect: defaultSqliteDialect,
      currentSnapshot,
      queryFn: connection.queryFn,
      close: async () => {},
    };
  }

  async function columnsOf(table: string): Promise<string[]> {
    const { rows } = await connection.queryFn(`PRAGMA table_info("${table}")`, []);
    return rows.map((row) => String(row.name));
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'vertz-db-sync-'));
    connection = await createConnection({
      dialect: 'sqlite',
      url: join(dir, 'app.db'),
      schema: '',
    });
  });

  afterEach(async () => {
    await connection.close();
    rmSync(dir, { recursive: true, force: true });
  });

  describe('Given an empty SQLite database', () => {
    it('then it creates every table of the schema', async () => {
      const result = await syncSchema(sqliteContext(tasksSchema()));

      expect(result.additions).toEqual(['table tasks']);
      expect(await columnsOf('tasks')).toEqual(['id', 'title']);
    });
  });

  describe('Given the tasks table exists and the schema adds a nullable column', () => {
    it('then it adds the column and keeps the existing rows', async () => {
      await syncSchema(sqliteContext(tasksSchema()));
      await connection.queryFn(`INSERT INTO "tasks" ("id", "title") VALUES ('1', 'keep me')`, []);

      const result = await syncSchema(sqliteContext(tasksSchema('notes')));

      expect(result.additions).toEqual(['tasks.notes']);
      expect(await columnsOf('tasks')).toEqual(['id', 'title', 'notes']);
      const { rows } = await connection.queryFn('SELECT "title" FROM "tasks"', []);
      expect(rows).toEqual([{ title: 'keep me' }]);
    });
  });

  describe('Given the database already matches the schema', () => {
    it('then it runs no SQL', async () => {
      await syncSchema(sqliteContext(tasksSchema('notes')));

      const result = await syncSchema(sqliteContext(tasksSchema('notes')));

      expect(result).toEqual({ additions: [], leftovers: [], skipped: [], sql: '' });
    });
  });

  describe('Given the tables were created by createDb({ migrations: { autoApply: true } })', () => {
    it('then the sync finds nothing to change', async () => {
      const tasks = d.table('tasks', {
        id: d.uuid().primary(),
        title: d.text().min(1),
        completed: d.boolean().default(false),
        createdAt: d.timestamp().default('now').readOnly(),
        updatedAt: d.timestamp().autoUpdate().readOnly(),
      });
      const db = createDb({
        models: { tasks: d.model(tasks) },
        dialect: 'sqlite',
        path: join(dir, 'app.db'),
        migrations: { autoApply: true },
      });
      await db.tasks.list();
      await db.close();

      const result = await syncSchema(sqliteContext(createSnapshot([tasks])));

      expect(result.sql).toBe('');
    });
  });

  describe('Given the schema no longer declares a column the database has', () => {
    it('then the column and its data stay and it is reported as a leftover', async () => {
      await syncSchema(sqliteContext(tasksSchema('notes')));
      await connection.queryFn(
        `INSERT INTO "tasks" ("id", "title", "notes") VALUES ('1', 't', 'precious')`,
        [],
      );

      const result = await syncSchema(sqliteContext(tasksSchema()));

      expect(result.sql).toBe('');
      expect(result.leftovers).toEqual([{ table: 'tasks', column: 'notes', blocksInserts: false }]);
      const { rows } = await connection.queryFn('SELECT "notes" FROM "tasks"', []);
      expect(rows).toEqual([{ notes: 'precious' }]);
    });

    it('then a NOT NULL leftover without a default is flagged as blocking inserts', async () => {
      await syncSchema(sqliteContext(tasksSchema()));

      const result = await syncSchema(
        sqliteContext(createSnapshot([d.table('tasks', { id: d.uuid().primary() })])),
      );

      expect(result.leftovers).toEqual([{ table: 'tasks', column: 'title', blocksInserts: true }]);
    });
  });

  describe('Given a table with rows and the starter createdAt/updatedAt columns are added', () => {
    const withTimestamps = () =>
      createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          title: d.text(),
          createdAt: d.timestamp().default('now').readOnly(),
          updatedAt: d.timestamp().autoUpdate().readOnly(),
          notes: d.text().nullable(),
        }),
      ]);

    beforeEach(async () => {
      await syncSchema(sqliteContext(tasksSchema()));
      await connection.queryFn(`INSERT INTO "tasks" ("id", "title") VALUES ('1', 'keep me')`, []);
    });

    it('then SQLite skips both columns and reports why, and adds the other new column', async () => {
      const result = await syncSchema(sqliteContext(withTimestamps()));

      expect(result.additions).toEqual(['tasks.notes']);
      expect(result.skipped).toEqual([
        expect.objectContaining({ table: 'tasks', column: 'createdAt' }),
        expect.objectContaining({ table: 'tasks', column: 'updatedAt' }),
      ]);
      expect(result.skipped[0]?.reason).toMatch(/not a constant/);
    });

    it('then the table keeps its columns and rows (only the plain column is added)', async () => {
      await syncSchema(sqliteContext(withTimestamps()));

      expect(await columnsOf('tasks')).toEqual(['id', 'title', 'notes']);
      const { rows } = await connection.queryFn('SELECT "id", "title" FROM "tasks"', []);
      expect(rows).toEqual([{ id: '1', title: 'keep me' }]);
    });
  });

  describe('Given SQLite and new UNIQUE and NOT NULL columns on a table with rows', () => {
    it('then both are skipped, with their reasons', async () => {
      await syncSchema(sqliteContext(tasksSchema()));
      await connection.queryFn(`INSERT INTO "tasks" ("id", "title") VALUES ('1', 't')`, []);

      const result = await syncSchema(
        sqliteContext(
          createSnapshot([
            d.table('tasks', {
              id: d.uuid().primary(),
              title: d.text(),
              slug: d.text().nullable().unique(),
              owner: d.text(),
            }),
          ]),
        ),
      );

      expect(result.additions).toEqual([]);
      expect(result.skipped.map((s) => [s.column, s.reason])).toEqual([
        ['slug', 'it is UNIQUE'],
        ['owner', 'it is NOT NULL without a default and the table has rows'],
      ]);
      expect(await columnsOf('tasks')).toEqual(['id', 'title']);
    });
  });

  describe('Given SQLite and a new NOT NULL column without a default on an empty table', () => {
    it('then the column is added', async () => {
      await syncSchema(sqliteContext(tasksSchema()));

      const result = await syncSchema(
        sqliteContext(
          createSnapshot([
            d.table('tasks', { id: d.uuid().primary(), title: d.text(), owner: d.text() }),
          ]),
        ),
      );

      expect(result.additions).toEqual(['tasks.owner']);
      expect(result.skipped).toEqual([]);
    });
  });

  describe('Given the last migration has title and the schema renames it to heading', () => {
    const v1 = () =>
      createSnapshot([d.table('tasks', { id: d.uuid().primary(), title: d.text() })]);
    const renamed = () =>
      createSnapshot([d.table('tasks', { id: d.uuid().primary(), heading: d.text() })]);

    it('then heading is not added while the database still has title', async () => {
      await syncSchema(sqliteContext(v1()));

      const result = await syncSchema({ ...sqliteContext(renamed()), previousSnapshot: v1() });

      expect(result.skipped).toEqual([
        { kind: 'rename', table: 'tasks', column: 'heading', from: 'title' },
      ]);
      expect(result.leftovers).toEqual([]);
      expect(await columnsOf('tasks')).toEqual(['id', 'title']);
    });

    it('then a database without title gets heading (nothing to rename)', async () => {
      const result = await syncSchema({ ...sqliteContext(renamed()), previousSnapshot: v1() });

      expect(result.skipped).toEqual([]);
      expect(await columnsOf('tasks')).toEqual(['id', 'heading']);
    });
  });

  describe('Given the schema adds an index on an existing column', () => {
    it('then the sync creates the index', async () => {
      await syncSchema(sqliteContext(tasksSchema()));
      const indexed = createSnapshot([
        d.table(
          'tasks',
          { id: d.uuid().primary(), title: d.text() },
          { indexes: [d.index('title')] },
        ),
      ]);

      const result = await syncSchema(sqliteContext(indexed));

      expect(result.sql).toContain('CREATE INDEX "idx_tasks_title"');
      const { rows } = await connection.queryFn(`PRAGMA index_list("tasks")`, []);
      expect(rows.map((row) => row.name)).toContain('idx_tasks_title');
      expect((await syncSchema(sqliteContext(indexed))).sql).toBe('');
    });
  });

  describe('Given a table the schema does not declare', () => {
    it('then it is left alone and not reported', async () => {
      await connection.queryFn('CREATE TABLE "other_app_table" ("id" TEXT)', []);

      const result = await syncSchema(sqliteContext(tasksSchema()));

      expect(result.leftovers).toEqual([]);
      expect(await columnsOf('other_app_table')).toEqual(['id']);
    });
  });
});

describe('Feature: vertz dev database schema sync on Postgres', () => {
  let pg: PGlite;
  let queryFn: MigrationQueryFn;

  beforeEach(async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    pg = new PGlite();
    queryFn = async (sql, params) => {
      if (params.length === 0) {
        const results = await pg.exec(sql);
        const rows = (results.at(-1)?.rows ?? []) as Record<string, unknown>[];
        return { rows, rowCount: rows.length };
      }
      const result = await pg.query(sql, [...params]);
      const rows = result.rows as Record<string, unknown>[];
      return { rows, rowCount: rows.length };
    };
  });

  afterEach(async () => {
    await pg.close();
  });

  describe('Given the tasks table exists and the schema adds a column', () => {
    it('then it adds the column', async () => {
      const context = (currentSnapshot: SchemaSnapshot): DbSyncContext => ({
        dialectName: 'postgres',
        dialect: defaultPostgresDialect,
        currentSnapshot,
        queryFn,
        close: async () => {},
      });
      await syncSchema(context(tasksSchema()));

      const result = await syncSchema(context(tasksSchema('notes')));

      expect(result.additions).toEqual(['tasks.notes']);
      const { rows } = await queryFn(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'tasks' ORDER BY ordinal_position`,
        [],
      );
      expect(rows.map((row) => row.column_name)).toEqual(['id', 'title', 'notes']);
    });
  });

  describe('Given a table with a camelCase Postgres enum column', () => {
    const context = (currentSnapshot: SchemaSnapshot): DbSyncContext => ({
      dialectName: 'postgres',
      dialect: defaultPostgresDialect,
      currentSnapshot,
      queryFn,
      close: async () => {},
    });
    const withStatus = (values: string[]) =>
      createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          status: d.enum('taskStatus', values).default('open'),
        }),
      ]);

    it('then the first sync creates the type and the table', async () => {
      const result = await syncSchema(context(withStatus(['open', 'done'])));

      expect(result.additions).toEqual(['table tasks']);
      const { rows } = await queryFn(
        `SELECT udt_name FROM information_schema.columns WHERE table_name = 'tasks' AND column_name = 'status'`,
        [],
      );
      expect(rows).toEqual([{ udt_name: 'task_status' }]);
    });

    it('then the next sync runs no SQL', async () => {
      await syncSchema(context(withStatus(['open', 'done'])));

      const result = await syncSchema(context(withStatus(['open', 'done'])));

      expect(result.sql).toBe('');
    });

    it('then a value added to the enum is added to the type', async () => {
      await syncSchema(context(withStatus(['open', 'done'])));

      const result = await syncSchema(context(withStatus(['open', 'done', 'archived'])));

      expect(result.additions).toEqual(['enum taskStatus value archived']);
      const { rows } = await queryFn(
        `SELECT unnest(enum_range(NULL::task_status))::text AS value`,
        [],
      );
      expect(rows.map((row) => row.value)).toEqual(['open', 'done', 'archived']);
    });
  });
});

describe('planSchemaSync', () => {
  describe('Given a camelCase table and column', () => {
    it('then it matches them to the snake_case names in the database', () => {
      const current = createSnapshot([
        d.table('taskComments', { id: d.uuid().primary(), createdBy: d.text() }),
      ]);
      const live: SchemaSnapshot = {
        version: 1,
        tables: {
          task_comments: {
            columns: {
              id: { type: 'text', nullable: false, primary: true, unique: false },
              created_by: { type: 'text', nullable: false, primary: false, unique: false },
            },
            indexes: [],
            foreignKeys: [],
            _metadata: {},
          },
        },
        enums: {},
      };

      const plan = planSchemaSync(current, live, 'postgres');

      expect(plan.additions).toEqual([]);
      expect(plan.leftovers).toEqual([]);
      expect(plan.baseline.tables.taskComments?.columns).toEqual(
        current.tables.taskComments?.columns,
      );
    });
  });

  describe('Given indexes and foreign keys on existing and new columns', () => {
    it('then the baseline keeps the indexes the database has and the foreign keys of its columns', () => {
      const column = { type: 'text', nullable: true, primary: false, unique: false };
      const current: SchemaSnapshot = {
        version: 1,
        tables: {
          comments: {
            columns: { id: column, taskId: column, authorId: column },
            indexes: [{ columns: ['taskId'] }, { columns: ['authorId'] }],
            foreignKeys: [
              { column: 'taskId', targetTable: 'tasks', targetColumn: 'id' },
              { column: 'authorId', targetTable: 'users', targetColumn: 'id' },
            ],
            _metadata: {},
          },
        },
        enums: {},
      };
      const live: SchemaSnapshot = {
        version: 1,
        tables: {
          comments: {
            columns: { id: column, task_id: column },
            indexes: [{ columns: ['task_id'], name: 'idx_comments_task_id' }],
            foreignKeys: [],
            _metadata: {},
          },
        },
        enums: {},
      };

      const { baseline, additions } = planSchemaSync(current, live, 'sqlite');

      expect(additions).toEqual(['comments.authorId']);
      // The index on authorId is missing from the database, so the sync creates it.
      expect(baseline.tables.comments?.indexes).toEqual([{ columns: ['taskId'] }]);
      expect(baseline.tables.comments?.foreignKeys).toEqual([
        { column: 'taskId', targetTable: 'tasks', targetColumn: 'id' },
      ]);
    });
  });

  describe('Given a Postgres enum the database does not have yet', () => {
    it('then the baseline leaves it out so the sync creates it', () => {
      const current: SchemaSnapshot = {
        version: 1,
        tables: {},
        enums: { status: ['open', 'done'], priority: ['low', 'high'] },
      };
      const live: SchemaSnapshot = { version: 1, tables: {}, enums: { status: ['open', 'done'] } };

      expect(planSchemaSync(current, live, 'postgres').baseline.enums).toEqual({
        status: ['open', 'done'],
      });
      // SQLite has no enum types: the generator emits nothing for them either way.
      expect(planSchemaSync(current, live, 'sqlite').baseline.enums).toEqual({});
    });
  });
});

describe('createDbSyncer', () => {
  function fakeLog() {
    const info: string[] = [];
    const errors: string[] = [];
    return {
      info,
      errors,
      log: {
        info: (message: string) => info.push(message),
        error: (message: string) => errors.push(message),
      },
    };
  }

  function fakeContext(overrides: Partial<DbSyncContext> = {}): DbSyncContext {
    return {
      dialectName: 'sqlite',
      dialect: defaultSqliteDialect,
      currentSnapshot: tasksSchema(),
      queryFn: vi.fn(),
      close: vi.fn(async () => {}),
      ...overrides,
    };
  }

  describe('Given vertz.config.ts has no db export', () => {
    it('then it prints the hint once and syncs nothing', async () => {
      const { info, errors, log } = fakeLog();
      const sync = createDbSyncer({ load: async () => null, log, sync: vi.fn() });

      await sync();
      await sync();

      expect(info).toEqual([
        'No `db` export in vertz.config.ts, so vertz dev does not sync the database schema.',
      ]);
      expect(errors).toEqual([]);
    });
  });

  describe('Given the config or schema fails to load', () => {
    it('then it prints the error and resolves', async () => {
      const { errors, log } = fakeLog();
      const sync = createDbSyncer({
        load: async () => {
          throw new Error('Failed to load schema file');
        },
        log,
        sync: vi.fn(),
      });

      await sync();

      expect(errors).toEqual(['Database schema sync skipped: Failed to load schema file']);
    });
  });

  describe('Given the sync adds a column', () => {
    it('then it prints what it added and closes the connection', async () => {
      const { info, log } = fakeLog();
      const context = fakeContext();
      const sync = createDbSyncer({
        load: async () => context,
        log,
        sync: async () => ({
          additions: ['tasks.notes'],
          leftovers: [],
          skipped: [],
          sql: 'ALTER …',
        }),
      });

      await sync();

      expect(info).toEqual(['Database schema synced: added tasks.notes']);
      expect(context.close).toHaveBeenCalledOnce();
    });
  });

  describe('Given a leftover column', () => {
    it('then it warns once, saying the column was kept', async () => {
      const { errors, log } = fakeLog();
      const sync = createDbSyncer({
        load: async () => fakeContext(),
        log,
        sync: async () => ({
          additions: [],
          leftovers: [
            { table: 'tasks', column: 'notes', blocksInserts: false },
            { table: 'tasks', column: 'title', blocksInserts: true },
          ],
          skipped: [],
          sql: '',
        }),
      });

      await sync();
      await sync();

      expect(errors).toEqual([
        'Database: tasks.notes is no longer in the schema. vertz dev never drops columns, so it stays with its data.',
        'Database: tasks.title is no longer in the schema. vertz dev never drops columns, so it stays with its data. It is NOT NULL without a default, so inserts into tasks fail until you drop it.',
      ]);
    });
  });

  describe('Given a column SQLite cannot add in place', () => {
    const skipped = {
      kind: 'sqlite-limit' as const,
      table: 'tasks',
      column: 'createdAt',
      reason: "its default (now()) is not a constant (.default('now') and .autoUpdate() use one)",
      hint: 'declare it .nullable() without that default',
    };
    const message =
      "Database: tasks.createdAt was not added: SQLite cannot add it to an existing table because its default (now()) is not a constant (.default('now') and .autoUpdate() use one). vertz dev never rebuilds tables, so tasks and its rows are untouched. Instead, declare it .nullable() without that default, or write the migration by hand: https://docs.vertz.dev/guides/db/migrations#sqlite-limits";

    it('then it explains why once while the column stays skipped, and again when it comes back', async () => {
      const { errors, log } = fakeLog();
      const results = [[skipped], [skipped], [], [skipped]];
      const sync = createDbSyncer({
        load: async () => fakeContext(),
        log,
        sync: async () => ({
          additions: [],
          leftovers: [],
          skipped: results.shift() ?? [],
          sql: '',
        }),
      });

      await sync();
      await sync();
      await sync();
      await sync();

      expect(errors).toEqual([message, message]);
    });
  });

  describe('Given a column the sync leaves for a pending rename', () => {
    it('then it says that vertz db migrate renames it', async () => {
      const { errors, log } = fakeLog();
      const sync = createDbSyncer({
        load: async () => fakeContext(),
        log,
        sync: async () => ({
          additions: [],
          leftovers: [],
          skipped: [{ kind: 'rename', table: 'tasks', column: 'heading', from: 'title' }],
          sql: '',
        }),
      });

      await sync();

      expect(errors).toEqual([
        'Database: tasks.heading was not added: it replaces tasks.title, which `vertz db migrate` will rename to heading (keeping its data). vertz dev never renames columns. Run `vertz db migrate` to apply the rename.',
      ]);
    });
  });

  describe('Given the sync keeps failing the same way for the same schema', () => {
    it('then it prints the error once, and again after the schema changes', async () => {
      const { errors, log } = fakeLog();
      let snapshot = tasksSchema();
      const sync = createDbSyncer({
        load: async () => fakeContext({ currentSnapshot: snapshot }),
        log,
        sync: () => Promise.reject(new Error('UNIQUE constraint failed: tasks.slug')),
      });

      await sync();
      await sync();
      snapshot = tasksSchema('notes');
      await sync();

      const message =
        'Database schema sync failed: UNIQUE constraint failed: tasks.slug. A new UNIQUE column needs distinct values in the existing rows: make it .nullable() (existing rows get NULL), or give the rows distinct values first.';
      expect(errors).toEqual([message, message]);
    });
  });

  describe('Given the sync fails', () => {
    it('then it prints the error, closes the connection and resolves', async () => {
      const { errors, log } = fakeLog();
      const context = fakeContext({
        close: vi.fn(async () => {
          throw new Error('close failed');
        }),
      });
      const sync = createDbSyncer({
        load: async () => context,
        log,
        sync: async () => {
          throw new Error('Cannot add a NOT NULL column with default value NULL');
        },
      });

      await sync();

      expect(errors).toEqual([
        'Database schema sync failed: Cannot add a NOT NULL column with default value NULL. A new NOT NULL column on an existing table needs a .default(...), or make it .nullable().',
      ]);
      expect(context.close).toHaveBeenCalledOnce();
    });
  });

  describe('Given the database does not answer in time', () => {
    it('then it gives up after the timeout and resolves', async () => {
      const { errors, log } = fakeLog();
      const sync = createDbSyncer({
        load: () => new Promise<DbSyncContext | null>(() => {}),
        log,
        sync: vi.fn(),
        timeoutMs: 5,
      });

      await sync();

      expect(errors).toEqual([
        'Database schema sync timed out after 5ms; starting the server without it.',
      ]);
    });

    describe('When the next save syncs while the timed-out sync is still running', () => {
      it('then it waits for that sync instead of running a second one alongside it', async () => {
        const { errors, log } = fakeLog();
        let finishFirst = () => {};
        const firstDone = new Promise<void>((resolve) => {
          finishFirst = resolve;
        });
        const load = vi
          .fn<() => Promise<DbSyncContext | null>>()
          .mockImplementationOnce(async () => {
            await firstDone;
            return null;
          })
          .mockImplementation(async () => null);
        const sync = createDbSyncer({ load, log, sync: vi.fn(), timeoutMs: 20 });

        await sync();
        const second = sync();
        await Promise.resolve();
        expect(load).toHaveBeenCalledTimes(1);
        finishFirst();
        await second;

        expect(load).toHaveBeenCalledTimes(2);
        expect(errors).toEqual([
          'Database schema sync timed out after 20ms; starting the server without it.',
        ]);
      });

      it('then it skips this sync when the earlier one is still running after the timeout', async () => {
        const { errors, log } = fakeLog();
        const load = vi.fn(() => new Promise<DbSyncContext | null>(() => {}));
        const sync = createDbSyncer({ load, log, sync: vi.fn(), timeoutMs: 5 });

        await sync();
        await sync();

        expect(load).toHaveBeenCalledTimes(1);
        expect(errors).toEqual([
          'Database schema sync timed out after 5ms; starting the server without it.',
          'Database schema sync skipped: the previous sync is still running after 5ms; starting the server without it.',
        ]);
      });
    });
  });
});
