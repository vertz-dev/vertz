import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TableSchemaRegistry } from '../sqlite-driver';
import {
  createLocalSqliteDriver,
  resolveLocalSqliteDatabase,
  sqliteMigrationQueryFn,
} from '../sqlite-driver';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TMP_DIR = join(tmpdir(), `vertz-test-${Date.now()}`);

function tmpDbPath(name: string): string {
  return join(TMP_DIR, name, 'test.db');
}

afterEach(() => {
  // Clean up temp directories
  if (existsSync(TMP_DIR)) {
    rmSync(TMP_DIR, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('createLocalSqliteDriver', () => {
  describe('Given a file-based path with non-existent parent directory', () => {
    describe('When creating the driver', () => {
      it('Then auto-creates parent directories', async () => {
        const dbPath = tmpDbPath('nested/deep');
        expect(existsSync(join(TMP_DIR, 'nested', 'deep'))).toBe(false);

        const driver = await createLocalSqliteDriver(dbPath);

        // Parent directory was created
        expect(existsSync(join(TMP_DIR, 'nested', 'deep'))).toBe(true);

        // Cleanup
        driver.close();
      });
    });
  });

  describe('Given a file-based path', () => {
    describe('When creating the driver', () => {
      it('Then enables WAL mode', async () => {
        const dbPath = tmpDbPath('wal-test');
        const driver = await createLocalSqliteDriver(dbPath);

        // WAL mode should be enabled — query PRAGMA to verify
        const result = await driver.query<{ journal_mode: string }>('PRAGMA journal_mode');
        expect(result[0]?.journal_mode).toBe('wal');

        await driver.close();
      });
    });
  });

  describe('Given an in-memory database', () => {
    describe('When calling isHealthy', () => {
      it('Then returns true for a healthy connection', async () => {
        const driver = await createLocalSqliteDriver(':memory:');

        const healthy = await driver.isHealthy();
        expect(healthy).toBe(true);

        await driver.close();
      });
    });

    describe('When calling close and then isHealthy', () => {
      it('Then returns false after close', async () => {
        const driver = await createLocalSqliteDriver(':memory:');

        await driver.close();

        const healthy = await driver.isHealthy();
        expect(healthy).toBe(false);
      });
    });
  });

  describe('Given a driver with table schema', () => {
    describe('When querying with DELETE FROM ... RETURNING', () => {
      it('Then converts values using the table schema', async () => {
        const tableSchema: TableSchemaRegistry = new Map([
          ['items', { id: 'integer', active: 'boolean' }],
        ]);
        const driver = await createLocalSqliteDriver(':memory:', tableSchema);

        // Create table and insert test data
        await driver.execute(
          'CREATE TABLE items (id INTEGER PRIMARY KEY, active INTEGER NOT NULL)',
        );
        await driver.execute('INSERT INTO items (id, active) VALUES (?, ?)', [1, 1]);

        // DELETE with RETURNING should convert boolean values
        const result = await driver.query<{ id: number; active: boolean }>(
          'DELETE FROM items WHERE id = ? RETURNING *',
          [1],
        );

        expect(result).toEqual([{ id: 1, active: true }]);

        await driver.close();
      });
    });
  });

  describe('Given a driver with table schema for UPDATE queries', () => {
    describe('When running an UPDATE ... RETURNING query', () => {
      it('Then converts values using the table schema', async () => {
        const tableSchema: TableSchemaRegistry = new Map([
          ['items', { id: 'integer', active: 'boolean' }],
        ]);
        const driver = await createLocalSqliteDriver(':memory:', tableSchema);

        await driver.execute(
          'CREATE TABLE items (id INTEGER PRIMARY KEY, active INTEGER NOT NULL)',
        );
        await driver.execute('INSERT INTO items (id, active) VALUES (?, ?)', [1, 0]);

        const result = await driver.query<{ id: number; active: boolean }>(
          'UPDATE items SET active = ? WHERE id = ? RETURNING *',
          [1, 1],
        );

        expect(result).toEqual([{ id: 1, active: true }]);

        await driver.close();
      });
    });
  });

  describe('Given SQL with $N placeholders (what sql`` and the auth stores emit)', () => {
    describe('When executing and querying with positional params', () => {
      it('Then binds $1, $2 to the params in order', async () => {
        const driver = await createLocalSqliteDriver(':memory:');
        await driver.execute('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');

        await driver.execute('INSERT INTO items (id, name) VALUES ($1, $2)', [1, 'first']);
        const rows = await driver.query<{ id: number; name: string }>(
          'SELECT id, name FROM items WHERE id = $1',
          [1],
        );

        expect(rows).toEqual([{ id: 1, name: 'first' }]);
        await driver.close();
      });

      it('Then binds repeated and out-of-order $N by number, not by position', async () => {
        const driver = await createLocalSqliteDriver(':memory:');

        const rows = await driver.query<{ b: string; a: string; again: string }>(
          'SELECT $2 AS b, $1 AS a, $1 AS again',
          ['one', 'two'],
        );

        expect(rows).toEqual([{ b: 'two', a: 'one', again: 'one' }]);
        await driver.close();
      });

      it('Then a "$1" inside a string literal is not treated as a placeholder', async () => {
        const driver = await createLocalSqliteDriver(':memory:');

        const rows = await driver.query<{ literal: string; value: string }>(
          "SELECT '$1' AS literal, ? AS value",
          ['bound'],
        );

        expect(rows).toEqual([{ literal: '$1', value: 'bound' }]);
        await driver.close();
      });

      it.each([
        { kind: 'backtick', alias: '`col$1`' },
        { kind: 'bracket', alias: '[col$1]' },
      ])('Then a "$1" inside a $kind-quoted identifier is not a placeholder', async ({ alias }) => {
        const driver = await createLocalSqliteDriver(':memory:');

        const rows = await driver.query<Record<string, string>>(`SELECT ? AS ${alias}`, ['bound']);

        expect(rows).toEqual([{ col$1: 'bound' }]);
        await driver.close();
      });
    });

    describe('When more params are passed than the $N placeholders use', () => {
      it('Then rejects like positional binding does', async () => {
        const driver = await createLocalSqliteDriver(':memory:');

        await expect(driver.query('SELECT $1 AS a', ['one', 'two'])).rejects.toThrow(
          /Too many parameter values/,
        );
        await driver.close();
      });
    });
  });

  describe('Given a statement that returns no rows', () => {
    describe('When running it through query()', () => {
      it('Then returns [] and applies the statement', async () => {
        const driver = await createLocalSqliteDriver(':memory:');

        const created = await driver.query('CREATE TABLE items (id INTEGER PRIMARY KEY)');
        const inserted = await driver.query('INSERT INTO items (id) VALUES ($1)', [7]);
        const rows = await driver.query<{ id: number }>('SELECT id FROM items');

        expect(created).toEqual([]);
        expect(inserted).toEqual([]);
        expect(rows).toEqual([{ id: 7 }]);
        await driver.close();
      });
    });
  });

  describe('Given SQL with several statements and no params (a migration file)', () => {
    describe('When running it through query()', () => {
      it('Then rejects and points to exec(), running none of the statements', async () => {
        const driver = await createLocalSqliteDriver(':memory:');

        await expect(driver.query('CREATE TABLE a (id INTEGER);\n\nSELECT 1;')).rejects.toThrow(
          /one statement.*exec\(\)/s,
        );
        const tables = await driver.query("SELECT name FROM sqlite_master WHERE type = 'table'");

        expect(tables).toEqual([]);
        await driver.close();
      });
    });

    describe('When running it through exec()', () => {
      it('Then runs every statement', async () => {
        const driver = await createLocalSqliteDriver(':memory:');

        await driver.exec('CREATE TABLE a (id INTEGER);\n\nCREATE TABLE b (id INTEGER);');
        const tables = await driver.query<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
        );

        expect(tables).toEqual([{ name: 'a' }, { name: 'b' }]);
        await driver.close();
      });
    });

    describe('When a script that opened a transaction fails part-way', () => {
      it('Then rolls the transaction back and leaves the foreign_keys setting alone', async () => {
        const driver = await createLocalSqliteDriver(':memory:');
        await driver.exec('PRAGMA foreign_keys = OFF');

        await expect(
          driver.exec(
            'BEGIN;\nCREATE TABLE a (id INTEGER);\nINSERT INTO missing VALUES (1);\nCOMMIT;',
          ),
        ).rejects.toThrow(/no such table: missing/);

        expect(await driver.query("SELECT name FROM sqlite_master WHERE name = 'a'")).toEqual([]);
        expect(await driver.query('PRAGMA foreign_keys')).toEqual([{ foreign_keys: 0 }]);
        // No transaction left open, or this fails with "cannot start a transaction within a transaction".
        await driver.exec('BEGIN; COMMIT;');
        await driver.close();
      });
    });

    describe('When the statements come with params', () => {
      it('Then rejects instead of running them unbound', async () => {
        const driver = await createLocalSqliteDriver(':memory:');

        await expect(
          driver.query('CREATE TABLE a (id INTEGER); INSERT INTO a (id) VALUES (?);', [1]),
        ).rejects.toThrow(/more than one statement/);
        await driver.close();
      });
    });
  });

  describe('Given a driver without table schema', () => {
    describe('When querying', () => {
      it('Then returns raw values without conversion', async () => {
        const driver = await createLocalSqliteDriver(':memory:');

        await driver.execute(
          'CREATE TABLE items (id INTEGER PRIMARY KEY, active INTEGER NOT NULL)',
        );
        await driver.execute('INSERT INTO items (id, active) VALUES (?, ?)', [1, 1]);

        const result = await driver.query<{ id: number; active: number }>('SELECT * FROM items');

        // Without schema, booleans stay as 0/1 integers
        expect(result).toEqual([{ id: 1, active: 1 }]);

        await driver.close();
      });
    });
  });
});

// ---------------------------------------------------------------------------
// resolveLocalSqliteDatabase — error handling
// ---------------------------------------------------------------------------

describe('resolveLocalSqliteDatabase', () => {
  describe('Given better-sqlite3 is unavailable', () => {
    describe('When resolving the database', () => {
      it('Then throws an error naming better-sqlite3 and how to install it', async () => {
        const failingImport = (_mod: string) => {
          throw new Error('Could not locate the bindings file');
        };

        await expect(resolveLocalSqliteDatabase(':memory:', failingImport)).rejects.toThrow(
          /Failed to initialize SQLite/,
        );
        await expect(resolveLocalSqliteDatabase(':memory:', failingImport)).rejects.toThrow(
          /Could not locate the bindings file/,
        );
        await expect(resolveLocalSqliteDatabase(':memory:', failingImport)).rejects.toThrow(
          /npm install better-sqlite3/,
        );
      });

      it('Then includes the database path in the error', async () => {
        const failingImport = (_mod: string) => {
          throw new Error('not available');
        };

        await expect(
          resolveLocalSqliteDatabase('/app/data/notes.db', failingImport),
        ).rejects.toThrow('/app/data/notes.db');
      });
    });
  });

  describe('Given better-sqlite3 is available', () => {
    describe('When resolving the database', () => {
      it('Then loads only better-sqlite3 and returns its database', async () => {
        const mockDb = { prepare: () => {}, exec: () => {}, close: () => {} };
        function MockDatabase() {
          return mockDb;
        }
        const requested: string[] = [];
        const mockImport = (mod: string) => {
          requested.push(mod);
          return { default: MockDatabase };
        };

        const db = await resolveLocalSqliteDatabase(':memory:', mockImport);
        expect(db).toBe(mockDb);
        expect(requested).toEqual(['better-sqlite3']);
      });

      it('Then accepts a module that is the constructor itself (CJS interop)', async () => {
        const mockDb = { prepare: () => {}, exec: () => {}, close: () => {} };
        function MockDatabase() {
          return mockDb;
        }

        const db = await resolveLocalSqliteDatabase(':memory:', () => MockDatabase);
        expect(db).toBe(mockDb);
      });
    });
  });
});

describe('sqliteMigrationQueryFn', () => {
  describe('Given a migration file with several statements', () => {
    it('Then runs every statement and returns no rows', async () => {
      const driver = await createLocalSqliteDriver(':memory:');
      const queryFn = sqliteMigrationQueryFn(driver);

      const result = await queryFn(
        "CREATE TABLE a (id INTEGER);\n-- a; comment\nCREATE TABLE b (note TEXT DEFAULT 'x;y');",
        [],
      );
      const tables = await queryFn(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
        [],
      );

      expect(result).toEqual({ rows: [], rowCount: 0 });
      expect(tables).toEqual({ rows: [{ name: 'a' }, { name: 'b' }], rowCount: 2 });
      await driver.close();
    });
  });

  describe('Given a single statement with params and a trailing semicolon', () => {
    it('Then binds the params and returns the rows', async () => {
      const driver = await createLocalSqliteDriver(':memory:');
      const queryFn = sqliteMigrationQueryFn(driver);

      const result = await queryFn('SELECT $1 AS name;', ['0001_init.sql']);

      expect(result).toEqual({ rows: [{ name: '0001_init.sql' }], rowCount: 1 });
      await driver.close();
    });
  });
});
