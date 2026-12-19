import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { d } from '../../d';
import { computeDiff } from '../differ';
import { introspectPostgres } from '../introspect';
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

describe('Feature: Postgres enum migrations', () => {
  let pg: PGlite;
  let queryFn: MigrationQueryFn;

  beforeEach(async () => {
    pg = new PGlite();
    queryFn = async (sql, params) => {
      if (params.length === 0) {
        const results = await pg.exec(sql);
        const rows = (results.at(-1)?.rows ?? []) as Record<string, unknown>[];
        return { rows, rowCount: rows.length };
      }
      const result = await pg.query(sql, [...params]);
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.rows.length };
    };
  });

  afterEach(async () => {
    await pg.close();
  });

  const tasksWithStatus = createSnapshot([
    d.table('tasks', {
      id: d.uuid().primary(),
      status: d.enum('status', ['open', 'done']).default('open'),
    }),
  ]);

  describe('Given a new table with a new enum column', () => {
    it('then the type is created once and the SQL runs', async () => {
      const sql = sqlFor(EMPTY, tasksWithStatus);

      expect(sql.match(/CREATE TYPE "status"/g)).toHaveLength(1);
      await queryFn(sql, []);
      const live = await introspectPostgres(queryFn);
      expect(live.enums).toEqual({ status: ['open', 'done'] });
      expect(live.tables.tasks?.columns.status?.udtName).toBe('status');
    });
  });

  describe('Given the enum type already exists in the database', () => {
    it('then creating it again is a no-op', async () => {
      await queryFn(`CREATE TYPE "status" AS ENUM ('open', 'done')`, []);

      await queryFn(sqlFor(EMPTY, tasksWithStatus), []);

      expect((await introspectPostgres(queryFn)).tables.tasks).toBeDefined();
    });
  });

  describe('Given a camelCase enum name', () => {
    it('then the column uses the snake_case enum type', async () => {
      const current = createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          state: d.enum('taskState', ['open', 'done']),
        }),
      ]);

      await queryFn(sqlFor(EMPTY, current), []);

      const live = await introspectPostgres(queryFn);
      expect(live.tables.tasks?.columns.state?.udtName).toBe('task_state');
    });
  });

  describe('Given an existing table gets a column with a new enum', () => {
    it('then the type is created before the column is added', async () => {
      const before = createSnapshot([d.table('tasks', { id: d.uuid().primary() })]);
      await queryFn(sqlFor(EMPTY, before), []);

      await queryFn(sqlFor(before, tasksWithStatus), []);

      const live = await introspectPostgres(queryFn);
      expect(live.tables.tasks?.columns.status?.udtName).toBe('status');
    });
  });

  describe('Given the schema adds a value to an existing enum', () => {
    it('then the value is added and can be used as the new default', async () => {
      await queryFn(sqlFor(EMPTY, tasksWithStatus), []);
      const after = createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          status: d.enum('status', ['open', 'done', 'archived']).default('open'),
        }),
      ]);

      const sql = sqlFor(tasksWithStatus, after);
      await queryFn(sql, []);
      // Running it again (e.g. the dev sync and then db migrate) is harmless.
      await queryFn(sql, []);

      expect((await introspectPostgres(queryFn)).enums.status).toEqual([
        'open',
        'done',
        'archived',
      ]);
    });
  });
});
