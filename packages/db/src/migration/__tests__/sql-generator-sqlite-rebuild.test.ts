import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createLocalSqliteDriver,
  type LocalSqliteDriver,
  sqliteMigrationQueryFn,
} from '../../client/sqlite-driver';
import { d } from '../../d';
import type { ColumnRecord } from '../../schema/table';
import { defaultSqliteDialect } from '../../dialect';
import { computeDiff } from '../differ';
import type { MigrationQueryFn } from '../runner';
import { createSnapshot, type SchemaSnapshot } from '../snapshot';
import { generateMigrationSql } from '../sql-generator';

const EMPTY: SchemaSnapshot = { version: 1, tables: {}, enums: {} };

function sqlFor(previous: SchemaSnapshot, current: SchemaSnapshot): string {
  return generateMigrationSql(
    computeDiff(previous, current).changes,
    { tables: current.tables, enums: current.enums },
    defaultSqliteDialect,
  );
}

const projects = d.table('projects', { id: d.uuid().primary(), name: d.text() });

function tasks(extra: ColumnRecord = {}) {
  return d.table(
    'tasks',
    { id: d.uuid().primary(), title: d.text(), projectId: d.uuid().nullable(), ...extra },
    { indexes: [d.index('title')] },
  );
}

function schema(extra: ColumnRecord = {}): SchemaSnapshot {
  const tasksTable = tasks(extra);
  return createSnapshot([
    d.model(projects),
    d.model(tasksTable, { project: d.ref.one(() => projects, 'projectId') }),
  ]);
}

describe('Feature: SQLite columns that ALTER TABLE ADD COLUMN cannot add', () => {
  let driver: LocalSqliteDriver;
  let queryFn: MigrationQueryFn;
  const v1 = schema();

  async function rows(sql: string) {
    return (await queryFn(sql, [])).rows;
  }

  beforeEach(async () => {
    driver = await createLocalSqliteDriver(':memory:');
    queryFn = sqliteMigrationQueryFn(driver);
    await queryFn(sqlFor(EMPTY, v1), []);
    await queryFn(`INSERT INTO "projects" ("id", "name") VALUES ('p1', 'Project')`, []);
    await queryFn(
      `INSERT INTO "tasks" ("id", "title", "project_id") VALUES ('t1', 'one', 'p1'), ('t2', 'two', NULL)`,
      [],
    );
  });

  afterEach(async () => {
    await driver.close();
  });

  describe.each<[string, ColumnRecord, string]>([
    ['a default of now', { createdAt: d.timestamp().default('now') }, 'created_at'],
    ['an autoUpdate timestamp', { updatedAt: d.timestamp().autoUpdate() }, 'updated_at'],
  ])('Given a table with rows and a new column with %s', (_, extra, dbColumn) => {
    const v2 = schema(extra);

    it('then the migration runs, keeps every row and fills the column', async () => {
      await queryFn(sqlFor(v1, v2), []);

      const result = await rows(
        `SELECT "id", "title", "${dbColumn}" IS NOT NULL AS "filled" FROM "tasks" ORDER BY "id"`,
      );
      expect(result).toEqual([
        { id: 't1', title: 'one', filled: 1 },
        { id: 't2', title: 'two', filled: 1 },
      ]);
    });

    it('then the table gets the same definition as a fresh CREATE TABLE', async () => {
      await queryFn(sqlFor(v1, v2), []);

      const fresh = await createLocalSqliteDriver(':memory:');
      const freshQuery = sqliteMigrationQueryFn(fresh);
      await freshQuery(sqlFor(EMPTY, v2), []);
      const definition = async (query: MigrationQueryFn) =>
        (
          await query(
            `SELECT "type", "name", "sql" FROM sqlite_master WHERE "tbl_name" = 'tasks' ORDER BY "name"`,
            [],
          )
        ).rows;
      expect(await definition(queryFn)).toEqual(await definition(freshQuery));
      await fresh.close();
    });
  });

  describe('Given a new UNIQUE column on a table with rows', () => {
    const v2 = schema({ slug: d.text().nullable().unique() });

    it('then the column is added and enforced as unique', async () => {
      await queryFn(sqlFor(v1, v2), []);

      await queryFn(`UPDATE "tasks" SET "slug" = 'a' WHERE "id" = 't1'`, []);
      await expect(
        queryFn(`UPDATE "tasks" SET "slug" = 'a' WHERE "id" = 't2'`, []),
      ).rejects.toThrow(/UNIQUE constraint failed/);
    });
  });

  describe('Given the rebuilt table is referenced and has indexes', () => {
    const v2 = schema({ createdAt: d.timestamp().default('now') });

    it('then its indexes and foreign keys are recreated and foreign keys stay on', async () => {
      await queryFn(sqlFor(v1, v2), []);

      expect((await rows(`PRAGMA index_list("tasks")`)).map((row) => row.name)).toContain(
        'idx_tasks_title',
      );
      expect(await rows(`PRAGMA foreign_key_list("tasks")`)).toMatchObject([
        { table: 'projects', from: 'project_id', to: 'id' },
      ]);
      expect(await rows('PRAGMA foreign_keys')).toEqual([{ foreign_keys: 1 }]);
      expect(await rows(`SELECT name FROM sqlite_master WHERE name LIKE '%vertz%'`)).toEqual([]);
    });
  });

  describe('Given the rebuilt table holds a row that breaks its foreign key', () => {
    it('then the check fails the migration and the table keeps its rows', async () => {
      await queryFn('PRAGMA foreign_keys = OFF', []);
      await queryFn(
        `INSERT INTO "tasks" ("id", "title", "project_id") VALUES ('t3', 'orphan', 'missing')`,
        [],
      );
      await queryFn('PRAGMA foreign_keys = ON', []);

      await expect(
        queryFn(sqlFor(v1, schema({ createdAt: d.timestamp().default('now') })), []),
      ).rejects.toThrow(/CHECK constraint failed: vertz_rebuild_row_count_or_foreign_key_check/);

      expect(await rows(`SELECT count(*) AS "n" FROM "tasks"`)).toEqual([{ n: 3 }]);
      expect(await rows(`SELECT name FROM sqlite_master WHERE name LIKE '%vertz%'`)).toEqual([]);
    });
  });

  describe('Given a new column that can be added with ALTER TABLE', () => {
    it('then no rebuild is generated', () => {
      const sql = sqlFor(v1, schema({ notes: d.text().nullable() }));

      expect(sql).toBe('ALTER TABLE "tasks" ADD COLUMN "notes" TEXT;');
    });
  });

  describe('Given a NOT NULL column without a default on a table with rows', () => {
    it('then the migration fails and leaves the table, its rows and the connection as they were', async () => {
      const v2 = schema({ owner: d.text() });

      await expect(queryFn(sqlFor(v1, v2), [])).rejects.toThrow(/NOT NULL constraint failed/);

      expect((await rows(`PRAGMA table_info("tasks")`)).map((row) => row.name)).toEqual([
        'id',
        'title',
        'project_id',
      ]);
      expect(await rows(`SELECT count(*) AS "n" FROM "tasks"`)).toEqual([{ n: 2 }]);
      expect(await rows(`SELECT name FROM sqlite_master WHERE name LIKE '%vertz%'`)).toEqual([]);
      expect(await rows('PRAGMA foreign_keys')).toEqual([{ foreign_keys: 1 }]);
      // No transaction left open: this would fail with "cannot start a transaction within a transaction".
      await queryFn('BEGIN; COMMIT;', []);
    });
  });
});
