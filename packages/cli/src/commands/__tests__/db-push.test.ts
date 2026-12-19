import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSnapshot, d, defaultSqliteDialect, type SchemaSnapshot } from '@vertz/db';
import { type DbCommandContext, dbPushAction } from '../db';
import { createConnection, type DbConnection } from '../load-db-context';

const EMPTY: SchemaSnapshot = { version: 1, tables: {}, enums: {} };

const tasksV1 = d.table('tasks', {
  id: d.uuid().primary(),
  title: d.text(),
});

const tasksV2 = d.table('tasks', {
  id: d.uuid().primary(),
  title: d.text(),
  notes: d.text().nullable(),
});

describe('Feature: vertz db push against a real SQLite database', () => {
  let dir: string;
  let connection: DbConnection;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'vertz-db-push-'));
    connection = await createConnection({
      dialect: 'sqlite',
      url: `sqlite:${join(dir, 'app.db')}`,
      schema: '',
    });
  });

  afterEach(async () => {
    await connection.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function context(currentSnapshot: SchemaSnapshot): DbCommandContext {
    return {
      queryFn: connection.queryFn,
      currentSnapshot,
      // No migrations/_snapshot.json yet, as in a fresh starter.
      previousSnapshot: EMPTY,
      migrationFiles: [],
      migrationsDir: join(dir, 'migrations'),
      existingFiles: [],
      dialect: defaultSqliteDialect,
      writeFile: async () => {},
      readFile: async () => '',
      close: async () => {},
    };
  }

  async function columns(table: string): Promise<string[]> {
    const { rows } = await connection.queryFn(`PRAGMA table_info(${table})`, []);
    return rows.map((row) => String(row.name));
  }

  describe('Given the table already exists (the app created it) and there is no snapshot', () => {
    beforeEach(async () => {
      await connection.queryFn('CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL)', []);
    });

    it('then push succeeds without recreating the table', async () => {
      const result = await dbPushAction({ ctx: context(createSnapshot([tasksV1])) });

      expect(result.ok).toBe(true);
      if (result.ok) expect(result.data.tablesAffected).toEqual([]);
    });

    it('then a new column in the schema is added to the existing table', async () => {
      const result = await dbPushAction({ ctx: context(createSnapshot([tasksV2])) });

      expect(result.ok).toBe(true);
      if (result.ok) expect(result.data.tablesAffected).toEqual(['tasks']);
      expect(await columns('tasks')).toEqual(['id', 'title', 'notes']);
    });

    it('then pushing the same schema twice changes nothing the second time', async () => {
      await dbPushAction({ ctx: context(createSnapshot([tasksV2])) });

      const second = await dbPushAction({ ctx: context(createSnapshot([tasksV2])) });

      expect(second.ok).toBe(true);
      if (second.ok) expect(second.data.sql).toBe('');
    });
  });

  describe('Given an empty database', () => {
    it('then push creates the table', async () => {
      const result = await dbPushAction({ ctx: context(createSnapshot([tasksV1])) });

      expect(result.ok).toBe(true);
      if (result.ok) expect(result.data.tablesAffected).toEqual(['tasks']);
      expect(await columns('tasks')).toEqual(['id', 'title']);
    });
  });
});
