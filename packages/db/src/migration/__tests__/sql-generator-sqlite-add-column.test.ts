import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createLocalSqliteDriver,
  type LocalSqliteDriver,
  sqliteMigrationQueryFn,
} from '../../client/sqlite-driver';
import { d } from '../../d';
import { defaultSqliteDialect } from '../../dialect';
import type { ColumnRecord } from '../../schema/table';
import { computeDiff } from '../differ';
import type { MigrationQueryFn } from '../runner';
import { createSnapshot, type SchemaSnapshot } from '../snapshot';
import { generateMigrationSql, sqliteAddColumnLimit } from '../sql-generator';

const EMPTY: SchemaSnapshot = { version: 1, tables: {}, enums: {} };

function sqlFor(previous: SchemaSnapshot, current: SchemaSnapshot): string {
  return generateMigrationSql(
    computeDiff(previous, current).changes,
    { tables: current.tables, enums: current.enums },
    defaultSqliteDialect,
  );
}

const projects = d.table('projects', { id: d.uuid().primary(), name: d.text() });

function schema(extra: ColumnRecord = {}): SchemaSnapshot {
  const tasks = d.table('tasks', { id: d.uuid().primary(), title: d.text(), ...extra });
  return createSnapshot([
    d.model(projects),
    d.model(tasks, 'projectId' in extra ? { project: d.ref.one(() => projects, 'projectId') } : {}),
  ]);
}

function limitFor(extra: ColumnRecord, options?: { tableHasRows?: boolean }) {
  const snapshot = schema(extra);
  const tasks = snapshot.tables.tasks;
  if (!tasks) throw new Error('no tasks table');
  const [column] = Object.keys(extra);
  if (!column) throw new Error('no column');
  return sqliteAddColumnLimit(column, tasks.columns[column] as never, tasks, options);
}

describe('Feature: SQLite columns added to an existing table', () => {
  describe('Given columns ALTER TABLE ADD COLUMN cannot add', () => {
    it.each<[string, ColumnRecord, RegExp]>([
      ['a default of now', { createdAt: d.timestamp().default('now') }, /not a constant/],
      ['an autoUpdate timestamp', { updatedAt: d.timestamp().autoUpdate() }, /not a constant/],
      ['a UNIQUE column', { slug: d.text().nullable().unique() }, /UNIQUE/],
      ['a PRIMARY KEY column', { code: d.text().primary() }, /PRIMARY KEY/],
      [
        'a foreign key with a default',
        { projectId: d.uuid().default("'p1'") },
        /foreign key and a default other than NULL/,
      ],
    ])('then sqliteAddColumnLimit explains why for %s', (_, extra, reason) => {
      expect(limitFor(extra)?.reason).toMatch(reason);
    });

    it('then the hint for a UNIQUE column names the unique index to declare instead', () => {
      expect(limitFor({ slug: d.text().nullable().unique() })?.hint).toContain(
        "d.index('slug', { unique: true })",
      );
    });
  });

  describe('Given a NOT NULL column without a default', () => {
    it('then it is a limit only when the table has rows', () => {
      expect(limitFor({ owner: d.text() })).toBeUndefined();
      expect(limitFor({ owner: d.text() }, { tableHasRows: true })?.reason).toMatch(
        /NOT NULL without a default/,
      );
    });
  });

  describe('Given columns ALTER TABLE ADD COLUMN can add', () => {
    it.each<[string, ColumnRecord]>([
      ['a nullable column', { notes: d.text().nullable() }],
      ['a constant default', { priority: d.integer().default(0) }],
      ['a boolean default', { done: d.boolean().default(false) }],
      ['a nullable foreign key', { projectId: d.uuid().nullable() }],
    ])('then sqliteAddColumnLimit returns nothing for %s', (_, extra) => {
      expect(limitFor(extra, { tableHasRows: true })).toBeUndefined();
    });
  });

  describe('Given a table with rows', () => {
    let driver: LocalSqliteDriver;
    let queryFn: MigrationQueryFn;

    beforeEach(async () => {
      driver = await createLocalSqliteDriver(':memory:');
      queryFn = sqliteMigrationQueryFn(driver);
      await queryFn(sqlFor(EMPTY, schema()), []);
      await queryFn(`INSERT INTO "projects" ("id", "name") VALUES ('p1', 'Project')`, []);
      await queryFn(`INSERT INTO "tasks" ("id", "title") VALUES ('t1', 'one')`, []);
    });

    afterEach(async () => {
      await driver.close();
    });

    describe('When a nullable foreign key column is added', () => {
      it('then the migration is one ALTER TABLE that keeps the foreign key', async () => {
        const sql = sqlFor(schema(), schema({ projectId: d.uuid().nullable() }));
        expect(sql).toBe(
          'ALTER TABLE "tasks" ADD COLUMN "project_id" TEXT REFERENCES "projects" ("id");',
        );

        await queryFn(sql, []);

        const { rows } = await queryFn('PRAGMA foreign_key_list("tasks")', []);
        expect(rows).toMatchObject([{ table: 'projects', from: 'project_id', to: 'id' }]);
        await expect(queryFn(`UPDATE "tasks" SET "project_id" = 'missing'`, [])).rejects.toThrow(
          /FOREIGN KEY constraint failed/,
        );
      });
    });

    describe('When a column with a constant default is added', () => {
      it('then existing rows get the default and keep their values', async () => {
        await queryFn(sqlFor(schema(), schema({ priority: d.integer().default(3) })), []);

        const { rows } = await queryFn('SELECT "id", "title", "priority" FROM "tasks"', []);
        expect(rows).toEqual([{ id: 't1', title: 'one', priority: 3 }]);
      });
    });
  });
});
