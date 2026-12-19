import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { d } from '../../d';
import { computeDiff } from '../differ';
import type { MigrationQueryFn } from '../runner';
import { createSnapshot, type SchemaSnapshot } from '../snapshot';
import { generateMigrationSql } from '../sql-generator';

const EMPTY: SchemaSnapshot = { version: 1, tables: {}, enums: {} };

function sqlFor(previous: SchemaSnapshot, current: SchemaSnapshot): string {
  return generateMigrationSql(computeDiff(previous, current).changes, {
    tables: current.tables,
    enums: current.enums,
  });
}

const projects = d.table('projects', { id: d.uuid().primary(), name: d.text() });
const tasksV1 = d.table('tasks', { id: d.uuid().primary(), title: d.text() });
const tasksV2 = d.table('tasks', {
  id: d.uuid().primary(),
  title: d.text(),
  projectId: d.uuid().nullable(),
});

const v1 = createSnapshot([d.model(projects), d.model(tasksV1)]);
const v2 = createSnapshot([
  d.model(projects),
  d.model(tasksV2, { project: d.ref.one(() => projects, 'projectId') }),
]);

describe('Feature: Postgres foreign keys on added columns', () => {
  let pg: PGlite;
  let queryFn: MigrationQueryFn;

  beforeEach(async () => {
    pg = new PGlite();
    queryFn = async (sql) => {
      const results = await pg.exec(sql);
      const rows = (results.at(-1)?.rows ?? []) as Record<string, unknown>[];
      return { rows, rowCount: rows.length };
    };
    await queryFn(sqlFor(EMPTY, v1), []);
  });

  afterEach(async () => {
    await pg.close();
  });

  describe('Given an existing table gets a column that references another table', () => {
    it('then the column is added with its foreign key', async () => {
      await queryFn(sqlFor(v1, v2), []);

      await expect(
        queryFn(
          `INSERT INTO "tasks" ("id", "title", "project_id") VALUES ('${crypto.randomUUID()}', 'x', '${crypto.randomUUID()}')`,
          [],
        ),
      ).rejects.toThrow(/foreign key/);
    });
  });
});
