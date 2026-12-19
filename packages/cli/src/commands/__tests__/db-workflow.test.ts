/**
 * The documented database workflow, end to end against real databases (SQLite file and
 * in-memory PGlite): `vertz dev` syncs a new column, `vertz db migrate` writes and records
 * the migration, `vertz db status` is clean and `vertz db deploy` applies the migrations to
 * a fresh database.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import {
  createSnapshot,
  d,
  defaultPostgresDialect,
  defaultSqliteDialect,
  type Dialect,
  type MigrationQueryFn,
  type SchemaSnapshot,
} from '@vertz/db';
import { syncSchema } from '../../dev-server/db-sync';
import {
  type DbCommandContext,
  dbDeployAction,
  dbMigrateAction,
  dbPushAction,
  dbStatusAction,
} from '../db';
import { createConnection, loadMigrationFiles } from '../load-db-context';

const EMPTY: SchemaSnapshot = { version: 1, tables: {}, enums: {} };

function schemaV1(): SchemaSnapshot {
  return createSnapshot([
    d.table('tasks', {
      id: d.uuid().primary(),
      title: d.text(),
      completed: d.boolean().default(false),
    }),
  ]);
}

type Variant = 'priority' | 'timestamps';

/** `priority` is a plain ADD COLUMN; SQLite cannot add the starter's timestamps in place. */
function schemaV2(variant: Variant = 'priority'): SchemaSnapshot {
  const added =
    variant === 'priority'
      ? { priority: d.integer().default(0) }
      : {
          createdAt: d.timestamp().default('now').readOnly(),
          updatedAt: d.timestamp().autoUpdate().readOnly(),
        };
  return createSnapshot([
    d.table('tasks', {
      id: d.uuid().primary(),
      title: d.text(),
      completed: d.boolean().default(false),
      ...added,
    }),
  ]);
}

interface Database {
  dialect: Dialect;
  queryFn: MigrationQueryFn;
  close: () => Promise<void>;
}

async function pglite(): Promise<Database> {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg: PGlite = new PGlite();
  return {
    dialect: defaultPostgresDialect,
    queryFn: async (sql, params) => {
      if (params.length === 0) {
        const results = await pg.exec(sql);
        const rows = (results.at(-1)?.rows ?? []) as Record<string, unknown>[];
        return { rows, rowCount: rows.length };
      }
      const result = await pg.query(sql, [...params]);
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.rows.length };
    },
    close: () => pg.close(),
  };
}

async function sqlite(path: string): Promise<Database> {
  const connection = await createConnection({ dialect: 'sqlite', url: path, schema: '' });
  return { dialect: defaultSqliteDialect, ...connection };
}

describe.each([
  ['SQLite', (dir: string, name: string) => sqlite(join(dir, name))],
  ['Postgres (PGlite)', () => pglite()],
] as const)('Feature: dev sync, then vertz db migrate, status and deploy on %s', (label, open) => {
  let dir: string;
  let migrationsDir: string;
  let dev: Database;
  const opened: Database[] = [];

  async function context(db: Database, currentSnapshot: SchemaSnapshot): Promise<DbCommandContext> {
    const migrationFiles = await loadMigrationFiles(migrationsDir);
    const { NodeSnapshotStorage } = await import('@vertz/db/internals');
    const saved = await new NodeSnapshotStorage().load(join(migrationsDir, '_snapshot.json'));
    const { readFile, mkdir, writeFile } = await import('node:fs/promises');
    return {
      queryFn: db.queryFn,
      currentSnapshot,
      previousSnapshot: saved ?? EMPTY,
      savedSnapshot: saved ?? undefined,
      migrationFiles,
      migrationsDir,
      existingFiles: migrationFiles.map((file) => file.name),
      dialect: db.dialect,
      writeFile: async (path, content) => {
        await mkdir(migrationsDir, { recursive: true });
        await writeFile(path, content, 'utf-8');
      },
      readFile: (path) => readFile(path, 'utf-8'),
      close: async () => {},
    };
  }

  async function connect(name: string): Promise<Database> {
    const db = await open(dir, name);
    opened.push(db);
    return db;
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'vertz-db-workflow-'));
    migrationsDir = join(dir, 'migrations');
    dev = await connect('dev.db');
    const init = await dbMigrateAction({
      ctx: await context(dev, schemaV1()),
      name: 'init',
      dryRun: false,
    });
    expect(init.ok).toBe(true);
    await dev.queryFn(
      `INSERT INTO "tasks" ("id", "title") VALUES ('00000000-0000-4000-8000-000000000001', 'keep me')`,
      [],
    );
  });

  afterEach(async () => {
    for (const db of opened.splice(0)) await db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const variants: [Variant, string[]][] =
    label === 'SQLite'
      ? [['priority', ['tasks.priority']]]
      : [
          ['priority', ['tasks.priority']],
          ['timestamps', ['tasks.createdAt', 'tasks.updatedAt']],
        ];

  if (label === 'SQLite') {
    describe('Given the schema adds the starter timestamps to the table with rows', () => {
      it('then vertz dev skips them and vertz db migrate fails without writing a file', async () => {
        const synced = await syncSchema({
          dialectName: dev.dialect.name,
          dialect: dev.dialect,
          currentSnapshot: schemaV2('timestamps'),
          queryFn: dev.queryFn,
          close: async () => {},
        });
        expect(synced.additions).toEqual([]);
        expect(synced.skipped.map((s) => s.column)).toEqual(['createdAt', 'updatedAt']);

        const result = await dbMigrateAction({
          ctx: await context(dev, schemaV2('timestamps')),
          name: 'timestamps',
          dryRun: false,
        });

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.message).toMatch(/tasks\.createdAt.*tasks\.updatedAt/s);
        expect((await loadMigrationFiles(migrationsDir)).map((f) => f.name)).toEqual([
          '0001_init.sql',
        ]);
        const { rows } = await dev.queryFn('SELECT "title" FROM "tasks"', []);
        expect(rows).toEqual([{ title: 'keep me' }]);
      });
    });
  }

  describe.each(variants)(
    'Given vertz dev synced new %s columns into the development database',
    (variant, additions) => {
      beforeEach(async () => {
        const synced = await syncSchema({
          dialectName: dev.dialect.name,
          dialect: dev.dialect,
          currentSnapshot: schemaV2(variant),
          queryFn: dev.queryFn,
          close: async () => {},
        });
        expect(synced.additions).toEqual(additions);
      });

      describe('When vertz db migrate generates the migration', () => {
        it('then it succeeds and records the migration', async () => {
          const result = await dbMigrateAction({
            ctx: await context(dev, schemaV2(variant)),
            name: 'add-priority',
            dryRun: false,
          });

          expect(result.ok).toBe(true);
          const { rows } = await dev.queryFn(
            'SELECT "name" FROM "_vertz_migrations" ORDER BY "id"',
            [],
          );
          expect(rows.map((row) => row.name)).toEqual(['0001_init.sql', '0002_add-priority.sql']);
        });

        it('then vertz db status reports nothing pending and no changes', async () => {
          await dbMigrateAction({
            ctx: await context(dev, schemaV2(variant)),
            name: 'p',
            dryRun: false,
          });

          const status = await dbStatusAction({ ctx: await context(dev, schemaV2(variant)) });

          expect(status.ok).toBe(true);
          if (!status.ok) return;
          expect(status.data.pending).toEqual([]);
          expect(status.data.codeChanges).toEqual([]);
          expect(status.data.drift).toEqual([]);
        });

        it('then vertz db deploy on a fresh database applies both migrations', async () => {
          await dbMigrateAction({
            ctx: await context(dev, schemaV2(variant)),
            name: 'p',
            dryRun: false,
          });
          const fresh = await connect('prod.db');

          const deployed = await dbDeployAction({
            ctx: await context(fresh, schemaV2(variant)),
            dryRun: false,
          });

          expect(deployed.ok && deployed.data.applied).toEqual(['0001_init.sql', '0002_p.sql']);
          const again = await dbDeployAction({
            ctx: await context(fresh, schemaV2(variant)),
            dryRun: false,
          });
          expect(again.ok && again.data.applied).toEqual([]);
        });

        it('then vertz db push afterwards has nothing to do', async () => {
          await dbMigrateAction({
            ctx: await context(dev, schemaV2(variant)),
            name: 'p',
            dryRun: false,
          });

          const pushed = await dbPushAction({ ctx: await context(dev, schemaV2(variant)) });

          expect(pushed.ok && pushed.data.sql).toBe('');
        });
      });
    },
  );

  describe('Given title is renamed to heading in the schema and vertz dev syncs', () => {
    const renamed = () =>
      createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          heading: d.text(),
          completed: d.boolean().default(false),
          priority: d.integer().default(0),
        }),
      ]);

    beforeEach(async () => {
      const ctx = await context(dev, renamed());
      const synced = await syncSchema({
        dialectName: dev.dialect.name,
        dialect: dev.dialect,
        currentSnapshot: renamed(),
        previousSnapshot: ctx.savedSnapshot,
        queryFn: dev.queryFn,
        close: async () => {},
      });
      expect(synced.additions).toEqual(['tasks.priority']);
      expect(synced.skipped).toEqual([
        expect.objectContaining({ kind: 'rename', table: 'tasks', column: 'heading' }),
      ]);
    });

    it('then vertz db migrate renames the column and keeps its data', async () => {
      const result = await dbMigrateAction({
        ctx: await context(dev, renamed()),
        name: 'rename',
        dryRun: false,
      });

      expect(result.ok).toBe(true);
      expect(result.ok && result.data.sql).toContain('RENAME COLUMN "title" TO "heading"');
      const { rows } = await dev.queryFn('SELECT "heading", "priority" FROM "tasks"', []);
      expect(rows).toEqual([{ heading: 'keep me', priority: 0 }]);
    });

    it('then vertz db status is clean afterwards', async () => {
      await dbMigrateAction({ ctx: await context(dev, renamed()), name: 'r', dryRun: false });

      const status = await dbStatusAction({ ctx: await context(dev, renamed()) });

      expect(status.ok && status.data.pending).toEqual([]);
      expect(status.ok && status.data.codeChanges).toEqual([]);
      expect(status.ok && status.data.drift).toEqual([]);
    });
  });

  describe('Given the migration SQL fails against the development database', () => {
    it('then vertz db migrate returns the error and records nothing', async () => {
      await dev.queryFn('DROP TABLE "tasks"', []);
      // A dropped table cannot get a new column.
      await dev.queryFn('CREATE TABLE "other" ("id" TEXT)', []);

      const result = await dbMigrateAction({
        ctx: await context(dev, schemaV2()),
        name: 'add-priority',
        dryRun: false,
      });

      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.error.message).toMatch(/0002_add-priority\.sql was not applied/);
      const { rows } = await dev.queryFn('SELECT "name" FROM "_vertz_migrations"', []);
      expect(rows.map((row) => row.name)).toEqual(['0001_init.sql']);
    });
  });
});
