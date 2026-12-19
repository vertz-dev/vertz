import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { unwrap } from '@vertz/errors';
import { defaultPostgresDialect, defaultSqliteDialect } from '../../dialect';
import type { MigrationFile } from '../runner';
import {
  computeChecksum,
  createMigrationRunner,
  findTransactionControl,
  parseMigrationName,
  rebuildsTables,
  splitLeadingEnumValues,
} from '../runner';

describe('MigrationRunner', () => {
  let db: PGlite;
  let queryFn: (
    sql: string,
    params: readonly unknown[],
  ) => Promise<{ rows: readonly Record<string, unknown>[]; rowCount: number }>;

  beforeAll(async () => {
    db = new PGlite();
    queryFn = async (sql: string, params: readonly unknown[]) => {
      const result = await db.query(sql, params as unknown[]);
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.rows.length };
    };
  });

  afterAll(async () => {
    await db.close();
  });

  it('creates the _vertz_migrations history table', async () => {
    const runner = createMigrationRunner();
    const result = await runner.createHistoryTable(queryFn);
    expect(result.ok).toBe(true);

    const tableResult = await db.query(
      "SELECT table_name FROM information_schema.tables WHERE table_name = '_vertz_migrations'",
    );
    expect(tableResult.rows).toHaveLength(1);
  });

  it('applies a migration and records it in history', async () => {
    const runner = createMigrationRunner();
    // History table already created in previous test

    const migrationSql = `
      CREATE TABLE "test_users" (
        "id" serial PRIMARY KEY,
        "name" text NOT NULL
      );
    `;

    const applyResult = await runner.apply(queryFn, migrationSql, '0001_initial.sql');
    expect(applyResult.ok).toBe(true);

    // Verify table was created
    const tableResult = await db.query(
      "SELECT table_name FROM information_schema.tables WHERE table_name = 'test_users'",
    );
    expect(tableResult.rows).toHaveLength(1);

    // Verify migration was recorded
    const appliedResult = await runner.getApplied(queryFn);
    expect(appliedResult.ok).toBe(true);
    const applied = unwrap(appliedResult);
    expect(applied).toHaveLength(1);
    expect(applied[0]?.name).toBe('0001_initial.sql');
    expect(applied[0]?.checksum).toBe(await computeChecksum(migrationSql));
  });

  it('getApplied returns migrations in order', async () => {
    const runner = createMigrationRunner();

    const migrationSql = `
      ALTER TABLE "test_users" ADD COLUMN "email" text;
    `;
    const applyResult = await runner.apply(queryFn, migrationSql, '0002_add_email.sql');
    expect(applyResult.ok).toBe(true);

    const appliedResult = await runner.getApplied(queryFn);
    expect(appliedResult.ok).toBe(true);
    const applied = unwrap(appliedResult);
    expect(applied).toHaveLength(2);
    expect(applied[0]?.name).toBe('0001_initial.sql');
    expect(applied[1]?.name).toBe('0002_add_email.sql');
  });

  it('getPending returns unapplied files sorted by timestamp', () => {
    const runner = createMigrationRunner();

    const files: MigrationFile[] = [
      {
        name: '0003_add_bio.sql',
        sql: 'ALTER TABLE test_users ADD COLUMN bio text;',
        timestamp: 3,
      },
      { name: '0001_initial.sql', sql: 'CREATE TABLE ...', timestamp: 1 },
      { name: '0002_add_email.sql', sql: 'ALTER TABLE ...', timestamp: 2 },
    ];

    const applied = [
      { name: '0001_initial.sql', checksum: 'abc', appliedAt: new Date() },
      { name: '0002_add_email.sql', checksum: 'def', appliedAt: new Date() },
    ];

    const pending = runner.getPending(files, applied);
    expect(pending).toHaveLength(1);
    expect(pending[0]?.name).toBe('0003_add_bio.sql');
  });

  it('detectDrift identifies modified migrations', async () => {
    const runner = createMigrationRunner();
    const originalSql = 'CREATE TABLE users (id serial PRIMARY KEY);';
    const modifiedSql = 'CREATE TABLE users (id uuid PRIMARY KEY);';

    const files: MigrationFile[] = [{ name: '0001_initial.sql', sql: modifiedSql, timestamp: 1 }];

    const applied = [
      {
        name: '0001_initial.sql',
        checksum: await computeChecksum(originalSql),
        appliedAt: new Date(),
      },
    ];

    const drifted = await runner.detectDrift(files, applied);
    expect(drifted).toEqual(['0001_initial.sql']);
  });

  it('detectDrift returns empty when checksums match', async () => {
    const runner = createMigrationRunner();
    const sql = 'CREATE TABLE users (id serial PRIMARY KEY);';

    const files: MigrationFile[] = [{ name: '0001_initial.sql', sql, timestamp: 1 }];
    const applied = [
      { name: '0001_initial.sql', checksum: await computeChecksum(sql), appliedAt: new Date() },
    ];

    const drifted = await runner.detectDrift(files, applied);
    expect(drifted).toEqual([]);
  });

  it('detectOutOfOrder identifies out-of-order migrations', () => {
    const runner = createMigrationRunner();

    const files: MigrationFile[] = [
      { name: '0001_initial.sql', sql: 'CREATE TABLE ...', timestamp: 1 },
      { name: '0002_add_email.sql', sql: 'ALTER TABLE ...', timestamp: 2 },
      { name: '0003_add_bio.sql', sql: 'ALTER TABLE ...', timestamp: 3 },
    ];

    // 0001 and 0003 applied, but 0002 is pending -> out-of-order
    const applied = [
      { name: '0001_initial.sql', checksum: 'abc', appliedAt: new Date() },
      { name: '0003_add_bio.sql', checksum: 'ghi', appliedAt: new Date() },
    ];

    const outOfOrder = runner.detectOutOfOrder(files, applied);
    expect(outOfOrder).toEqual(['0002_add_email.sql']);
  });

  describe('dry-run mode', () => {
    it('returns SQL without executing when dryRun is true', async () => {
      const runner = createMigrationRunner();

      const migrationSql = `
        CREATE TABLE "dry_run_table" (
          "id" serial PRIMARY KEY,
          "value" text NOT NULL
        );
      `;

      const applyResult = await runner.apply(queryFn, migrationSql, '0003_dry_run.sql', {
        dryRun: true,
      });

      // Verify the result is success
      expect(applyResult.ok).toBe(true);
      const result = unwrap(applyResult);

      // Verify the result contains the expected data
      expect(result.dryRun).toBe(true);
      expect(result.name).toBe('0003_dry_run.sql');
      expect(result.sql).toBe(migrationSql);
      expect(result.checksum).toBe(await computeChecksum(migrationSql));
      expect(result.statements).toHaveLength(2);
      expect(result.statements[0]).toBe(migrationSql);
      expect(result.statements[1]).toContain('INSERT INTO');

      // Verify the table was NOT created
      const tableResult = await db.query(
        "SELECT table_name FROM information_schema.tables WHERE table_name = 'dry_run_table'",
      );
      expect(tableResult.rows).toHaveLength(0);

      // Verify no migration was recorded in history
      const appliedResult = await runner.getApplied(queryFn);
      expect(appliedResult.ok).toBe(true);
      const applied = unwrap(appliedResult);
      const dryRunEntry = applied.find((a) => a.name === '0003_dry_run.sql');
      expect(dryRunEntry).toBeUndefined();
    });

    it('dry-run output matches what non-dry-run would execute', async () => {
      const runner = createMigrationRunner();

      const migrationSql = `
        ALTER TABLE "test_users" ADD COLUMN "bio" text;
      `;
      const migrationName = '0003_add_bio.sql';

      // Get dry-run result
      const dryApplyResult = await runner.apply(queryFn, migrationSql, migrationName, {
        dryRun: true,
      });
      expect(dryApplyResult.ok).toBe(true);
      const dryResult = unwrap(dryApplyResult);

      // Now actually apply
      const realApplyResult = await runner.apply(queryFn, migrationSql, migrationName);
      expect(realApplyResult.ok).toBe(true);
      const realResult = unwrap(realApplyResult);

      // SQL and statements should match
      expect(dryResult.sql).toBe(realResult.sql);
      expect(dryResult.checksum).toBe(realResult.checksum);
      expect(dryResult.statements).toEqual(realResult.statements);
      expect(dryResult.name).toBe(realResult.name);

      // Only dryRun flag should differ
      expect(dryResult.dryRun).toBe(true);
      expect(realResult.dryRun).toBe(false);
    });

    it('apply returns ApplyResult with dryRun false by default', async () => {
      const runner = createMigrationRunner();

      const migrationSql = `
        ALTER TABLE "test_users" ADD COLUMN "avatar" text;
      `;

      const applyResult = await runner.apply(queryFn, migrationSql, '0004_add_avatar.sql');
      expect(applyResult.ok).toBe(true);
      const result = unwrap(applyResult);

      expect(result.dryRun).toBe(false);
      expect(result.name).toBe('0004_add_avatar.sql');
      expect(result.sql).toBe(migrationSql);
      expect(result.checksum).toBe(await computeChecksum(migrationSql));
      expect(result.statements).toHaveLength(2);
    });
  });
});

describe('parseMigrationName', () => {
  it('parses valid migration filename', () => {
    const result = parseMigrationName('0001_initial.sql');
    expect(result).toEqual({ timestamp: 1, name: '0001_initial.sql' });
  });

  it('parses multi-word migration filename', () => {
    const result = parseMigrationName('0042_add_user_bio.sql');
    expect(result).toEqual({ timestamp: 42, name: '0042_add_user_bio.sql' });
  });

  it('returns null for invalid filename', () => {
    expect(parseMigrationName('invalid.sql')).toBeNull();
    expect(parseMigrationName('_snapshot.json')).toBeNull();
    expect(parseMigrationName('_lock.json')).toBeNull();
  });
});

describe('computeChecksum', () => {
  it('returns consistent hash for same input', async () => {
    const sql = 'CREATE TABLE users (id serial PRIMARY KEY);';
    expect(await computeChecksum(sql)).toBe(await computeChecksum(sql));
  });

  it('returns different hash for different input', async () => {
    expect(await computeChecksum('SELECT 1')).not.toBe(await computeChecksum('SELECT 2'));
  });
});

describe('dialect-aware DDL', () => {
  it('defaults to postgres DDL when no dialect is provided', async () => {
    const captured: string[] = [];
    const mockQueryFn = async (sql: string, _params: readonly unknown[]) => {
      captured.push(sql);
      return { rows: [] as Record<string, unknown>[], rowCount: 0 };
    };

    const runner = createMigrationRunner();
    await runner.createHistoryTable(mockQueryFn);

    expect(captured).toHaveLength(1);
    const ddl = captured[0]!;
    expect(ddl).toContain('serial PRIMARY KEY');
    expect(ddl).toContain('timestamp with time zone');
    expect(ddl).toContain('now()');
  });

  it('generates SQLite DDL when sqlite dialect is provided', async () => {
    const captured: string[] = [];
    const mockQueryFn = async (sql: string, _params: readonly unknown[]) => {
      captured.push(sql);
      return { rows: [] as Record<string, unknown>[], rowCount: 0 };
    };

    const runner = createMigrationRunner({ dialect: defaultSqliteDialect });
    await runner.createHistoryTable(mockQueryFn);

    expect(captured).toHaveLength(1);
    const ddl = captured[0]!;
    expect(ddl).toContain('INTEGER PRIMARY KEY AUTOINCREMENT');
    expect(ddl).not.toContain('serial');
    expect(ddl).not.toContain('timestamp with time zone');
    expect(ddl).toContain("datetime('now')");
  });

  it('generates Postgres DDL when postgres dialect is explicitly provided', async () => {
    const captured: string[] = [];
    const mockQueryFn = async (sql: string, _params: readonly unknown[]) => {
      captured.push(sql);
      return { rows: [] as Record<string, unknown>[], rowCount: 0 };
    };

    const runner = createMigrationRunner({ dialect: defaultPostgresDialect });
    await runner.createHistoryTable(mockQueryFn);

    expect(captured).toHaveLength(1);
    const ddl = captured[0]!;
    expect(ddl).toContain('serial PRIMARY KEY');
    expect(ddl).toContain('timestamp with time zone');
    expect(ddl).toContain('now()');
    expect(ddl).not.toContain('AUTOINCREMENT');
    expect(ddl).not.toContain("datetime('now')");
  });

  it('uses sqlite parameter syntax in INSERT when sqlite dialect is provided', async () => {
    const captured: { sql: string; params: readonly unknown[] }[] = [];
    const mockQueryFn = async (sql: string, params: readonly unknown[]) => {
      captured.push({ sql, params });
      return { rows: [] as Record<string, unknown>[], rowCount: 0 };
    };

    const runner = createMigrationRunner({ dialect: defaultSqliteDialect });
    await runner.apply(mockQueryFn, 'CREATE TABLE foo (id INTEGER);', '0001_test.sql');

    // BEGIN, the migration, the history INSERT, COMMIT
    expect(captured.map((call) => call.sql.split(' ')[0])).toEqual([
      'BEGIN',
      'CREATE',
      'INSERT',
      'COMMIT',
    ]);
    const insertCall = captured[2]!;
    expect(insertCall.sql).toContain('VALUES (?, ?)');
    expect(insertCall.sql).not.toContain('$1');
  });

  it('rolls the transaction back when the migration fails (SQLite)', async () => {
    const captured: string[] = [];
    const mockQueryFn = async (sql: string) => {
      captured.push(sql);
      if (sql.startsWith('CREATE')) throw new Error('boom');
      if (sql === 'ROLLBACK') throw new Error('no transaction is active');
      return { rows: [] as Record<string, unknown>[], rowCount: 0 };
    };

    const runner = createMigrationRunner({ dialect: defaultSqliteDialect });
    const result = await runner.apply(mockQueryFn, 'CREATE TABLE foo (id INTEGER);', '0001.sql');

    expect(result.ok).toBe(false);
    expect(captured).toEqual(['BEGIN', 'CREATE TABLE foo (id INTEGER);', 'ROLLBACK']);
  });

  it('keeps foreign keys on for a file that neither drops nor renames a table (SQLite)', async () => {
    const captured: string[] = [];
    const mockQueryFn = async (sql: string) => {
      captured.push(sql.split(' (')[0]!);
      const rows = sql === 'PRAGMA foreign_keys' ? [{ foreign_keys: 1 }] : [];
      return { rows: rows as Record<string, unknown>[], rowCount: rows.length };
    };

    const runner = createMigrationRunner({ dialect: defaultSqliteDialect });
    const result = await runner.apply(mockQueryFn, 'DELETE FROM "projects";', '0001.sql');

    expect(result.ok).toBe(true);
    expect(captured).toEqual([
      'BEGIN',
      'DELETE FROM "projects";',
      'INSERT INTO "_vertz_migrations"',
      'COMMIT',
    ]);
  });

  it('turns foreign keys off around a table rebuild and checks them before COMMIT (SQLite)', async () => {
    const captured: string[] = [];
    const mockQueryFn = async (sql: string) => {
      captured.push(sql.split(' (')[0]!);
      const rows = sql === 'PRAGMA foreign_keys' ? [{ foreign_keys: 1 }] : [];
      return { rows: rows as Record<string, unknown>[], rowCount: rows.length };
    };

    const runner = createMigrationRunner({ dialect: defaultSqliteDialect });
    const result = await runner.apply(mockQueryFn, 'DROP TABLE foo;', '0001.sql');

    expect(result.ok).toBe(true);
    expect(captured).toEqual([
      'PRAGMA foreign_keys',
      'PRAGMA foreign_keys = OFF',
      'BEGIN',
      'PRAGMA foreign_key_check',
      'DROP TABLE foo;',
      'PRAGMA foreign_key_check',
      'INSERT INTO "_vertz_migrations"',
      'COMMIT',
      'PRAGMA foreign_keys = ON',
    ]);
  });

  it('turns foreign keys back on when the migration fails (SQLite)', async () => {
    const captured: string[] = [];
    const mockQueryFn = async (sql: string) => {
      captured.push(sql);
      if (sql.startsWith('DROP')) throw new Error('boom');
      const rows = sql === 'PRAGMA foreign_keys' ? [{ foreign_keys: 1 }] : [];
      return { rows: rows as Record<string, unknown>[], rowCount: rows.length };
    };

    const runner = createMigrationRunner({ dialect: defaultSqliteDialect });
    const result = await runner.apply(mockQueryFn, 'DROP TABLE foo;', '0001.sql');

    expect(result.ok).toBe(false);
    expect(captured.slice(-2)).toEqual(['ROLLBACK', 'PRAGMA foreign_keys = ON']);
  });

  it('wraps a non-SQLite migration in BEGIN/COMMIT when transaction is on', async () => {
    const captured: string[] = [];
    const mockQueryFn = async (sql: string) => {
      captured.push(sql.split(' ')[0]!);
      return { rows: [] as Record<string, unknown>[], rowCount: 0 };
    };

    const runner = createMigrationRunner({ dialect: defaultPostgresDialect, transaction: true });
    await runner.apply(mockQueryFn, 'CREATE TABLE foo (id integer);', '0001.sql');

    expect(captured).toEqual(['BEGIN', 'CREATE', 'INSERT', 'COMMIT']);
  });

  it('runs without BEGIN/COMMIT when transaction is off', async () => {
    const captured: string[] = [];
    const mockQueryFn = async (sql: string) => {
      captured.push(sql);
      return { rows: [] as Record<string, unknown>[], rowCount: 0 };
    };

    const runner = createMigrationRunner({ dialect: defaultSqliteDialect, transaction: false });
    await runner.apply(mockQueryFn, 'CREATE TABLE foo (id INTEGER);', '0001.sql');

    expect(captured.map((sql) => sql.split(' ')[0])).toEqual(['CREATE', 'INSERT']);
  });

  it('dry-run statements reflect sqlite parameter syntax', async () => {
    const mockQueryFn = async (_sql: string, _params: readonly unknown[]) => {
      return { rows: [] as Record<string, unknown>[], rowCount: 0 };
    };

    const runner = createMigrationRunner({ dialect: defaultSqliteDialect });
    const result = await runner.apply(
      mockQueryFn,
      'CREATE TABLE foo (id INTEGER);',
      '0001_test.sql',
      {
        dryRun: true,
      },
    );

    expect(result.ok).toBe(true);
    const applied = unwrap(result);
    expect(applied.statements[1]).toContain('VALUES (?, ?)');
    expect(applied.statements[1]).not.toContain('$1');
  });

  it('uses postgres parameter syntax in INSERT when postgres dialect is provided', async () => {
    const captured: { sql: string; params: readonly unknown[] }[] = [];
    const mockQueryFn = async (sql: string, params: readonly unknown[]) => {
      captured.push({ sql, params });
      return { rows: [] as Record<string, unknown>[], rowCount: 0 };
    };

    const runner = createMigrationRunner({ dialect: defaultPostgresDialect });
    await runner.apply(mockQueryFn, 'CREATE TABLE foo (id serial);', '0001_test.sql');

    // Second call is the INSERT into history
    const insertCall = captured[1]!;
    expect(insertCall.sql).toContain('VALUES ($1, $2)');
    expect(insertCall.sql).not.toContain('?');
  });
});

describe('Error handling', () => {
  let db: PGlite;
  let queryFn: (
    sql: string,
    params: readonly unknown[],
  ) => Promise<{ rows: readonly Record<string, unknown>[]; rowCount: number }>;

  beforeAll(async () => {
    db = new PGlite();
    queryFn = async (sql: string, params: readonly unknown[]) => {
      const result = await db.query(sql, params as unknown[]);
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.rows.length };
    };
  });

  afterAll(async () => {
    await db.close();
  });

  it('returns error when apply fails with invalid SQL', async () => {
    const runner = createMigrationRunner();
    await runner.createHistoryTable(queryFn);

    const invalidSql = 'CREATE INVALID SQL SYNTAX';
    const result = await runner.apply(queryFn, invalidSql, '9999_invalid.sql');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('MIGRATION_QUERY_ERROR');
      expect(result.error.message).toContain('Failed to apply migration');
    }
  });

  it('returns error when getApplied is called before history table exists', async () => {
    const freshDb = new PGlite();
    const freshQueryFn = async (sql: string, params: readonly unknown[]) => {
      const result = await freshDb.query(sql, params as unknown[]);
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.rows.length };
    };

    const runner = createMigrationRunner();
    const result = await runner.getApplied(freshQueryFn);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('MIGRATION_QUERY_ERROR');
      expect(result.error.message).toContain('Failed to retrieve applied migrations');
    }

    await freshDb.close();
  });

  it('returns error when createHistoryTable fails due to permissions or other DB error', async () => {
    // Mock a queryFn that always throws
    const failingQueryFn = async () => {
      throw new Error('Permission denied');
    };

    const runner = createMigrationRunner();
    const result = await runner.createHistoryTable(failingQueryFn);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('MIGRATION_QUERY_ERROR');
      expect(result.error.message).toContain('Failed to create migration history table');
      expect(result.error.cause).toBeDefined();
    }
  });
});

describe('splitLeadingEnumValues', () => {
  it('splits the ADD VALUE statements at the start of a migration from the rest', () => {
    const sql = [
      '-- new values',
      `ALTER TYPE "task_status" ADD VALUE IF NOT EXISTS 'it''s';`,
      '',
      `ALTER TYPE status ADD VALUE 'b' BEFORE 'c';`,
      '',
      'ALTER TABLE "tasks" ADD COLUMN "s" "task_status" DEFAULT \'it\'\'s\';',
    ].join('\n');

    expect(splitLeadingEnumValues(sql)).toEqual({
      enumValues: [
        `ALTER TYPE "task_status" ADD VALUE IF NOT EXISTS 'it''s';`,
        `ALTER TYPE status ADD VALUE 'b' BEFORE 'c';`,
      ],
      rest: `ALTER TABLE "tasks" ADD COLUMN "s" "task_status" DEFAULT 'it''s';`,
    });
  });

  it('leaves an ADD VALUE that follows another statement in the rest', () => {
    const sql = `CREATE TABLE "a" ("id" int);\nALTER TYPE "s" ADD VALUE 'x';`;

    expect(splitLeadingEnumValues(sql)).toEqual({ enumValues: [], rest: sql });
  });

  it('returns an empty rest when the migration only adds values', () => {
    expect(splitLeadingEnumValues(`ALTER TYPE "s" ADD VALUE 'x';\n`)).toEqual({
      enumValues: [`ALTER TYPE "s" ADD VALUE 'x';`],
      rest: '',
    });
  });
});

describe('Feature: a Postgres migration that uses an enum value it adds', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`CREATE TYPE "mood" AS ENUM ('ok'); CREATE TABLE "t" ("id" int);`);
  });

  afterAll(async () => {
    await db.close();
  });

  it('then apply() commits the new value first, so the rest of the file can use it', async () => {
    const queryFn = async (sql: string, params: readonly unknown[]) => {
      if (params.length === 0) {
        const results = await db.exec(sql);
        const rows = (results.at(-1)?.rows ?? []) as Record<string, unknown>[];
        return { rows, rowCount: rows.length };
      }
      const result = await db.query(sql, [...params]);
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.rows.length };
    };
    const runner = createMigrationRunner({ dialect: defaultPostgresDialect });
    unwrap(await runner.createHistoryTable(queryFn));

    const result = await runner.apply(
      queryFn,
      `ALTER TYPE "mood" ADD VALUE IF NOT EXISTS 'great';\n\nALTER TABLE "t" ADD COLUMN "m" "mood" DEFAULT 'great';`,
      '0002_great.sql',
    );

    expect(result.ok).toBe(true);
    expect(result.ok && result.data.statements).toHaveLength(3);
  });
});

describe('findTransactionControl', () => {
  it('finds a top-level COMMIT', () => {
    expect(findTransactionControl('CREATE TABLE a (id TEXT);\ncommit;')).toBe('COMMIT');
  });

  it('ignores ROLLBACK TO a savepoint', () => {
    expect(findTransactionControl('SAVEPOINT s; ROLLBACK TO s; ROLLBACK TRANSACTION TO s;')).toBe(
      undefined,
    );
  });

  it("ignores a trigger body's BEGIN ... END, keywords in strings and comments", () => {
    const sql =
      'CREATE TEMP TRIGGER t AFTER INSERT ON a BEGIN UPDATE a SET n = 1; END;\n' +
      "INSERT INTO log VALUES ('COMMIT;'); -- BEGIN;\n/* END; */";
    expect(findTransactionControl(sql)).toBe(undefined);
  });

  it('finds a BEGIN after a trigger', () => {
    const sql = 'CREATE TRIGGER t AFTER INSERT ON a BEGIN SELECT 1; END;\nBEGIN IMMEDIATE;';
    expect(findTransactionControl(sql)).toBe('BEGIN');
  });
});

describe('rebuildsTables', () => {
  it('is true for a DROP TABLE', () => {
    expect(rebuildsTables('CREATE TABLE a (id TEXT);\ndrop table if exists "b";')).toBe(true);
  });

  it('is true for an ALTER TABLE ... RENAME TO', () => {
    expect(rebuildsTables('ALTER TABLE "a new" RENAME TO "a";')).toBe(true);
  });

  it('is false for DELETE, UPDATE, a column rename and keywords in strings and comments', () => {
    const sql =
      'DELETE FROM "projects";\nUPDATE a SET n = 1;\n' +
      'ALTER TABLE "a" RENAME COLUMN "x" TO "y";\n' +
      "INSERT INTO log VALUES ('DROP TABLE a;'); -- DROP TABLE a;\n/* ALTER TABLE a RENAME TO b; */";
    expect(rebuildsTables(sql)).toBe(false);
  });
});
