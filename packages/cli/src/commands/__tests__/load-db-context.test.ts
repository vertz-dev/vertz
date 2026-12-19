import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelDef } from '@vertz/db/internals';
import {
  createConnection,
  extractSchemaEntries,
  loadDbSyncContext,
  loadMigrationFiles,
  parseSqliteUrl,
} from '../load-db-context';

// ---------------------------------------------------------------------------
// extractSchemaEntries
// ---------------------------------------------------------------------------

describe('extractSchemaEntries', () => {
  it('finds objects with _name and _columns as TableDefs', () => {
    const module = {
      users: { _name: 'users', _columns: { id: {} }, _indexes: [], _shared: false },
      posts: { _name: 'posts', _columns: { id: {} }, _indexes: [], _shared: false },
      notATable: 'hello',
      alsoNot: 42,
      nullValue: null,
    };

    const entries = extractSchemaEntries(module as Record<string, unknown>);

    expect(entries).toHaveLength(2);
  });

  it('finds ModelDef objects (table + relations)', () => {
    const fakeTable = { _name: 'users', _columns: { id: {} }, _indexes: [], _shared: false };
    const module = {
      users: { table: fakeTable, relations: {}, schemas: {} },
    };

    const entries = extractSchemaEntries(module as Record<string, unknown>);

    expect(entries).toHaveLength(1);
    // Should be the ModelDef itself, not the inner table
    const entry = entries[0] as ModelDef;
    expect(entry.table).toBe(fakeTable);
    expect(entry.relations).toEqual({});
  });

  it('deduplicates when both table and model wrapping it are exported', () => {
    const fakeTable = { _name: 'users', _columns: { id: {} }, _indexes: [], _shared: false };
    const module = {
      usersTable: fakeTable,
      users: { table: fakeTable, relations: { org: {} }, schemas: {} },
    };

    const entries = extractSchemaEntries(module as Record<string, unknown>);

    // Should deduplicate — prefer ModelDef over bare TableDef
    expect(entries).toHaveLength(1);
    const entry = entries[0] as ModelDef;
    expect(entry.table).toBe(fakeTable);
    expect(entry.relations).toEqual({ org: {} });
  });

  it('returns empty array when no entries found', () => {
    const module = {
      config: { setting: true },
      name: 'my-app',
    };

    const entries = extractSchemaEntries(module as Record<string, unknown>);

    expect(entries).toHaveLength(0);
  });

  it('skips objects missing _columns (not a TableDef)', () => {
    const module = {
      partial: { _name: 'partial' },
    };

    const entries = extractSchemaEntries(module as Record<string, unknown>);

    expect(entries).toHaveLength(0);
  });

  it('skips objects missing _name (not a TableDef)', () => {
    const module = {
      partial: { _columns: {} },
    };

    const entries = extractSchemaEntries(module as Record<string, unknown>);

    expect(entries).toHaveLength(0);
  });

  it('skips objects where _columns is not an object', () => {
    const module = {
      bad: { _name: 'bad', _columns: 'not-an-object' },
    };

    const entries = extractSchemaEntries(module as Record<string, unknown>);

    expect(entries).toHaveLength(0);
  });

  it('skips objects where _columns is null', () => {
    const module = {
      bad: { _name: 'bad', _columns: null },
    };

    const entries = extractSchemaEntries(module as Record<string, unknown>);

    expect(entries).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// parseSqliteUrl
// ---------------------------------------------------------------------------

describe('parseSqliteUrl', () => {
  it('returns ./app.db when url is undefined', () => {
    expect(parseSqliteUrl(undefined)).toBe('./app.db');
  });

  it('strips sqlite: prefix from simple path', () => {
    expect(parseSqliteUrl('sqlite:./my.db')).toBe('./my.db');
  });

  it('strips sqlite:/// to produce absolute path', () => {
    expect(parseSqliteUrl('sqlite:///tmp/data.db')).toBe('/tmp/data.db');
  });

  it('strips sqlite:// prefix gracefully', () => {
    expect(parseSqliteUrl('sqlite://relative/path.db')).toBe('relative/path.db');
  });

  it('returns ./app.db when url is sqlite: with no path', () => {
    expect(parseSqliteUrl('sqlite:')).toBe('./app.db');
  });

  it('returns ./app.db when url is sqlite:// with no trailing path', () => {
    expect(parseSqliteUrl('sqlite://')).toBe('./app.db');
  });

  it('returns bare path unchanged when no sqlite: prefix', () => {
    expect(parseSqliteUrl('/absolute/path.db')).toBe('/absolute/path.db');
  });
});

// ---------------------------------------------------------------------------
// loadMigrationFiles
// ---------------------------------------------------------------------------

describe('loadMigrationFiles', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = join(
      tmpdir(),
      `vertz-test-migrations-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    await mkdir(tempDir, { recursive: true });
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('reads .sql files and parses migration names', async () => {
    await writeFile(join(tempDir, '0001_create-users.sql'), 'CREATE TABLE users (id INTEGER);');
    await writeFile(join(tempDir, '0002_add-posts.sql'), 'CREATE TABLE posts (id INTEGER);');

    const files = await loadMigrationFiles(tempDir);

    expect(files).toHaveLength(2);
    expect(files[0]?.name).toBe('0001_create-users.sql');
    expect(files[0]?.timestamp).toBe(1);
    expect(files[0]?.sql).toBe('CREATE TABLE users (id INTEGER);');
    expect(files[1]?.name).toBe('0002_add-posts.sql');
    expect(files[1]?.timestamp).toBe(2);
    expect(files[1]?.sql).toBe('CREATE TABLE posts (id INTEGER);');
  });

  it('returns empty array when directory does not exist', async () => {
    const files = await loadMigrationFiles(join(tempDir, 'nonexistent'));

    expect(files).toHaveLength(0);
  });

  it('skips non-sql files', async () => {
    await writeFile(join(tempDir, '0001_init.sql'), 'CREATE TABLE t (id INT);');
    await writeFile(join(tempDir, '_snapshot.json'), '{}');
    await writeFile(join(tempDir, 'README.md'), '# Migrations');

    const files = await loadMigrationFiles(tempDir);

    expect(files).toHaveLength(1);
    expect(files[0]?.name).toBe('0001_init.sql');
  });

  it('skips sql files that do not match NNNN_name.sql pattern', async () => {
    await writeFile(join(tempDir, '0001_valid.sql'), 'SELECT 1;');
    await writeFile(join(tempDir, 'manual.sql'), 'SELECT 2;');

    const files = await loadMigrationFiles(tempDir);

    expect(files).toHaveLength(1);
    expect(files[0]?.name).toBe('0001_valid.sql');
  });

  it('returns files sorted by timestamp', async () => {
    await writeFile(join(tempDir, '0003_third.sql'), 'SELECT 3;');
    await writeFile(join(tempDir, '0001_first.sql'), 'SELECT 1;');
    await writeFile(join(tempDir, '0002_second.sql'), 'SELECT 2;');

    const files = await loadMigrationFiles(tempDir);

    expect(files).toHaveLength(3);
    expect(files[0]?.timestamp).toBe(1);
    expect(files[1]?.timestamp).toBe(2);
    expect(files[2]?.timestamp).toBe(3);
  });

  it('re-throws non-ENOENT readdir errors', async () => {
    // Pass a file path instead of a directory — readdir will throw ENOTDIR
    const filePath = join(tempDir, 'not-a-dir.txt');
    await writeFile(filePath, 'content');

    await expect(loadMigrationFiles(filePath)).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------
// loadDbContext — error-path tests
// ---------------------------------------------------------------------------

describe('loadDbContext', () => {
  const originalCwd = process.cwd;
  let tempDir: string;

  beforeEach(async () => {
    tempDir = join(tmpdir(), `vertz-test-ctx-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await mkdir(tempDir, { recursive: true });
    process.cwd = () => tempDir;
  });

  afterEach(async () => {
    process.cwd = originalCwd;
    await rm(tempDir, { recursive: true, force: true });
  });

  it('throws with helpful message when vertz.config.ts does not exist', async () => {
    const { loadDbContext } = await import('../load-db-context');

    await expect(loadDbContext()).rejects.toThrow('Could not find vertz.config.ts');
  });

  it('throws with example config when config has no db export', async () => {
    await writeFile(join(tempDir, 'vertz.config.ts'), 'export default { compiler: {} };');

    const { loadDbContext } = await import('../load-db-context');

    await expect(loadDbContext()).rejects.toThrow('No `db` export found');
  });

  it('throws when db config is missing dialect', async () => {
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { schema: './schema.ts' };`,
    );

    const { loadDbContext } = await import('../load-db-context');

    await expect(loadDbContext()).rejects.toThrow('Missing `dialect`');
  });

  it('throws when db config is missing schema', async () => {
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite' };`,
    );

    const { loadDbContext } = await import('../load-db-context');

    await expect(loadDbContext()).rejects.toThrow('Missing `schema`');
  });

  it('throws when schema file does not exist', async () => {
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', schema: './nonexistent.ts' };`,
    );

    const { loadDbContext } = await import('../load-db-context');

    await expect(loadDbContext()).rejects.toThrow('Schema file not found');
  });

  it('throws when schema file exports no table definitions', async () => {
    await writeFile(join(tempDir, 'schema.ts'), 'export const config = { setting: true };');
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', schema: './schema.ts' };`,
    );

    const { loadDbContext } = await import('../load-db-context');

    await expect(loadDbContext()).rejects.toThrow('No table definitions found');
  });

  it('throws parse error when config file exists but has syntax errors', async () => {
    await writeFile(join(tempDir, 'vertz.config.ts'), 'export const db = {{{BAD SYNTAX');

    const { loadDbContext } = await import('../load-db-context');

    await expect(loadDbContext()).rejects.toThrow('could not be parsed');
  });

  it('throws when schema file exists but has syntax errors', async () => {
    await writeFile(join(tempDir, 'schema.ts'), 'export const users = {{{BAD');
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', schema: './schema.ts' };`,
    );

    const { loadDbContext } = await import('../load-db-context');

    await expect(loadDbContext()).rejects.toThrow('Failed to load schema file');
  });
});

// ---------------------------------------------------------------------------
// loadDbContext — happy path with real SQLite
// ---------------------------------------------------------------------------

// Schema file content that exports duck-typed TableDef objects
const SCHEMA_TS = `
export const users = {
  _name: 'users',
  _columns: {
    id: { _meta: { sqlType: 'uuid', nullable: false, primary: true, unique: false, hasDefault: false, _annotations: {} } },
    name: { _meta: { sqlType: 'text', nullable: false, primary: false, unique: false, hasDefault: false, _annotations: {} } },
  },
  _indexes: [],
  _shared: false,
};
`;

describe('loadDbContext (happy path)', () => {
  const originalCwd = process.cwd;
  let tempDir: string;

  beforeEach(async () => {
    tempDir = join(
      tmpdir(),
      `vertz-test-happy-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    await mkdir(join(tempDir, 'migrations'), { recursive: true });
    process.cwd = () => tempDir;
  });

  afterEach(async () => {
    process.cwd = originalCwd;
    await rm(tempDir, { recursive: true, force: true });
  });

  it('reads the database URL from the project .env files, like vertz dev', async () => {
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', url: process.env.VERTZ_TEST_DB_URL, schema: './schema.ts' };`,
    );
    await writeFile(
      join(tempDir, '.env.development'),
      `VERTZ_TEST_DB_URL=${join(tempDir, 'dev.db')}\n`,
    );
    const { loadDbContext } = await import('../load-db-context');

    const ctx = await loadDbContext();
    await ctx.queryFn('SELECT 1', []);
    await ctx.close();

    expect(existsSync(join(tempDir, 'dev.db'))).toBe(true);
    expect(process.env.VERTZ_TEST_DB_URL).toBeUndefined();
  });

  describe("Given env: 'base' (vertz db deploy and db status)", () => {
    const config = `export default {};
export const db = { dialect: 'sqlite', url: process.env.VERTZ_TEST_DB_URL, schema: './schema.ts' };`;

    beforeEach(async () => {
      await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
      await writeFile(join(tempDir, 'vertz.config.ts'), config);
      await writeFile(join(tempDir, '.env'), `VERTZ_TEST_DB_URL=${join(tempDir, 'base.db')}\n`);
      await writeFile(
        join(tempDir, '.env.development'),
        `VERTZ_TEST_DB_URL=${join(tempDir, 'dev.db')}\n`,
      );
      await writeFile(
        join(tempDir, '.env.development.local'),
        `VERTZ_TEST_DB_URL=${join(tempDir, 'dev-local.db')}\n`,
      );
    });

    afterEach(() => {
      delete process.env.VERTZ_TEST_DB_URL;
    });

    async function openedDatabase(env?: 'development' | 'base'): Promise<string[]> {
      const { loadDbContext } = await import('../load-db-context');
      const ctx = await loadDbContext(env ? { env } : undefined);
      await ctx.queryFn('SELECT 1', []);
      await ctx.close();
      return ['base.db', 'local.db', 'dev.db', 'dev-local.db', 'shell.db'].filter((f) =>
        existsSync(join(tempDir, f)),
      );
    }

    it('then .env.development files are not read', async () => {
      expect(await openedDatabase('base')).toEqual(['base.db']);
    });

    it('then .env.local wins over .env', async () => {
      await writeFile(
        join(tempDir, '.env.local'),
        `VERTZ_TEST_DB_URL=${join(tempDir, 'local.db')}\n`,
      );

      expect(await openedDatabase('base')).toEqual(['local.db']);
    });

    it('then the shell wins over the files', async () => {
      process.env.VERTZ_TEST_DB_URL = join(tempDir, 'shell.db');

      expect(await openedDatabase('base')).toEqual(['shell.db']);
    });

    it('then the default (development) reads .env.development.local last', async () => {
      await writeFile(
        join(tempDir, '.env.local'),
        `VERTZ_TEST_DB_URL=${join(tempDir, 'local.db')}\n`,
      );

      expect(await openedDatabase()).toEqual(['dev-local.db']);
    });
  });

  it('returns a fully populated DbCommandContext with sqlite dialect', async () => {
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', url: 'sqlite:${join(tempDir, 'test.db')}', schema: './schema.ts' };`,
    );
    await writeFile(join(tempDir, 'migrations', '0001_init.sql'), 'CREATE TABLE users (id TEXT);');

    const { loadDbContext } = await import('../load-db-context');
    const ctx = await loadDbContext();

    expect(ctx.currentSnapshot.version).toBe(1);
    expect(ctx.currentSnapshot.tables).toHaveProperty('users');
    expect(ctx.currentSnapshot.tables.users?.columns).toHaveProperty('id');
    expect(ctx.currentSnapshot.tables.users?.columns).toHaveProperty('name');
    expect(ctx.previousSnapshot).toEqual({ version: 1, tables: {}, enums: {} });
    expect(ctx.savedSnapshot).toBeUndefined();
    expect(ctx.migrationsDir).toBe(join(tempDir, 'migrations'));
    expect(ctx.migrationFiles).toHaveLength(1);
    expect(ctx.migrationFiles[0]?.name).toBe('0001_init.sql');
    expect(ctx.existingFiles).toEqual(['0001_init.sql']);
    expect(ctx.dialect.name).toBe('sqlite');
    expect(typeof ctx.queryFn).toBe('function');
    expect(typeof ctx.writeFile).toBe('function');
    expect(typeof ctx.readFile).toBe('function');
    expect(typeof ctx.close).toBe('function');

    await ctx.close();
  });

  it('loads saved snapshot as previousSnapshot when present', async () => {
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', url: 'sqlite:${join(tempDir, 'test2.db')}', schema: './schema.ts' };`,
    );
    const savedSnap = {
      version: 1,
      tables: { old_table: { columns: {}, indexes: [], foreignKeys: [], _metadata: {} } },
      enums: {},
    };
    await writeFile(join(tempDir, 'migrations', '_snapshot.json'), JSON.stringify(savedSnap));

    const { loadDbContext } = await import('../load-db-context');
    const ctx = await loadDbContext();

    expect(ctx.previousSnapshot).toEqual(savedSnap);
    expect(ctx.savedSnapshot).toEqual(savedSnap);

    await ctx.close();
  });

  it('uses custom migrationsDir and snapshotPath when configured', async () => {
    const customDir = join(tempDir, 'db', 'migs');
    await mkdir(customDir, { recursive: true });
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = {
  dialect: 'sqlite',
  url: 'sqlite:${join(tempDir, 'test3.db')}',
  schema: './schema.ts',
  migrationsDir: './db/migs',
  snapshotPath: './db/snap.json',
};`,
    );
    await writeFile(join(customDir, '0001_init.sql'), 'SELECT 1;');

    const { loadDbContext } = await import('../load-db-context');
    const ctx = await loadDbContext();

    expect(ctx.migrationsDir).toBe(customDir);
    expect(ctx.migrationFiles).toHaveLength(1);

    await ctx.close();
  });

  it('writeFile creates directories and writes content', async () => {
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', url: 'sqlite:${join(tempDir, 'test4.db')}', schema: './schema.ts' };`,
    );

    const { loadDbContext } = await import('../load-db-context');
    const ctx = await loadDbContext();

    const testPath = join(tempDir, 'nested', 'dir', 'test.sql');
    await ctx.writeFile(testPath, 'CREATE TABLE test;');

    const content = await readFile(testPath, 'utf-8');
    expect(content).toBe('CREATE TABLE test;');

    await ctx.close();
  });

  it('readFile reads file content', async () => {
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', url: 'sqlite:${join(tempDir, 'test5.db')}', schema: './schema.ts' };`,
    );
    await writeFile(join(tempDir, 'test-read.txt'), 'hello from readFile');

    const { loadDbContext } = await import('../load-db-context');
    const ctx = await loadDbContext();

    const content = await ctx.readFile(join(tempDir, 'test-read.txt'));
    expect(content).toBe('hello from readFile');

    await ctx.close();
  });
});

// ---------------------------------------------------------------------------
// loadAutoMigrateContext
// ---------------------------------------------------------------------------

describe('loadDbSyncContext', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = join(
      tmpdir(),
      `vertz-test-dbsync-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    await mkdir(tempDir, { recursive: true });
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('returns null when the project has no vertz.config.ts', async () => {
    expect(await loadDbSyncContext(tempDir)).toBeNull();
  });

  it('returns null when vertz.config.ts has no db export', async () => {
    await writeFile(join(tempDir, 'vertz.config.ts'), 'export default {};');

    expect(await loadDbSyncContext(tempDir)).toBeNull();
  });

  it('resolves a relative SQLite path from the project root, not the cwd', async () => {
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', url: '.vertz/data/app.db', schema: './schema.ts' };`,
    );

    const ctx = await loadDbSyncContext(tempDir);
    try {
      expect(ctx?.dialectName).toBe('sqlite');
      expect(ctx?.dialect.name).toBe('sqlite');
      expect(Object.keys(ctx?.currentSnapshot.tables ?? {})).toEqual(['users']);
      await ctx?.queryFn('SELECT 1', []);
      expect(existsSync(join(tempDir, '.vertz', 'data', 'app.db'))).toBe(true);
    } finally {
      await ctx?.close();
    }
  });

  it('reads the schema again on every call (no module cache)', async () => {
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', url: ':memory:', schema: './schema.ts' };`,
    );
    const first = await loadDbSyncContext(tempDir);
    await first?.close();

    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS.replaceAll('users', 'members'));
    const second = await loadDbSyncContext(tempDir);
    await second?.close();

    expect(Object.keys(second?.currentSnapshot.tables ?? {})).toEqual(['members']);
  });

  it('loads the last migration snapshot (custom snapshotPath) as previousSnapshot', async () => {
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', url: ':memory:', schema: './schema.ts', snapshotPath: './db/snap.json' };`,
    );
    const snapshot = { version: 1, tables: {}, enums: { mood: ['ok'] } };
    await mkdir(join(tempDir, 'db'), { recursive: true });
    await writeFile(join(tempDir, 'db', 'snap.json'), JSON.stringify(snapshot));

    const ctx = await loadDbSyncContext(tempDir);
    await ctx?.close();

    expect(ctx?.previousSnapshot).toEqual(snapshot);
  });

  it('has no previousSnapshot before the first migration', async () => {
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'sqlite', url: ':memory:', schema: './schema.ts', migrationsDir: './m' };`,
    );

    const ctx = await loadDbSyncContext(tempDir);
    await ctx?.close();

    expect(ctx && 'previousSnapshot' in ctx).toBe(false);
  });

  it('uses the Postgres dialect for a postgres config', async () => {
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'postgres', url: 'postgres://localhost:1/none', schema: './schema.ts' };`,
    );

    const ctx = await loadDbSyncContext(tempDir);

    expect(ctx?.dialectName).toBe('postgres');
    expect(ctx?.dialect.name).toBe('postgres');
    await ctx?.close().catch(() => {});
  });

  describe('Given the database URL comes from .env files', () => {
    const config = `export default {};
export const db = { dialect: 'sqlite', url: process.env.VERTZ_TEST_DB_URL, schema: './schema.ts' };`;

    afterEach(() => {
      delete process.env.VERTZ_TEST_DB_URL;
    });

    it('then the config sees the values vertz dev gives the server, .env.local winning', async () => {
      await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
      await writeFile(join(tempDir, 'vertz.config.ts'), config);
      await writeFile(join(tempDir, '.env'), 'VERTZ_TEST_DB_URL=from-env.db\n');
      await writeFile(join(tempDir, '.env.local'), 'VERTZ_TEST_DB_URL=from-env-local.db\n');

      const ctx = await loadDbSyncContext(tempDir);
      await ctx?.queryFn('SELECT 1', []);
      await ctx?.close();

      expect(existsSync(join(tempDir, 'from-env-local.db'))).toBe(true);
      expect(existsSync(join(tempDir, 'from-env.db'))).toBe(false);
      // The values are applied only while the config loads.
      expect(process.env.VERTZ_TEST_DB_URL).toBeUndefined();
    });

    it('then the shell environment wins over the files', async () => {
      await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
      await writeFile(join(tempDir, 'vertz.config.ts'), config);
      await writeFile(join(tempDir, '.env'), 'VERTZ_TEST_DB_URL=from-env.db\n');
      process.env.VERTZ_TEST_DB_URL = join(tempDir, 'from-shell.db');

      const ctx = await loadDbSyncContext(tempDir);
      await ctx?.queryFn('SELECT 1', []);
      await ctx?.close();

      expect(existsSync(join(tempDir, 'from-shell.db'))).toBe(true);
      expect(process.env.VERTZ_TEST_DB_URL).toBe(join(tempDir, 'from-shell.db'));
    });

    it('then a url that is set but empty is an error, not the default database', async () => {
      await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
      await writeFile(join(tempDir, 'vertz.config.ts'), config);

      await expect(loadDbSyncContext(tempDir)).rejects.toThrow(
        /`url` in the vertz\.config\.ts db export is empty/,
      );
      expect(existsSync(join(tempDir, 'app.db'))).toBe(false);
    });
  });

  it('throws instead of connecting to the default database when a postgres url is missing', async () => {
    await writeFile(join(tempDir, 'schema.ts'), SCHEMA_TS);
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export default {};
export const db = { dialect: 'postgres', schema: './schema.ts' };`,
    );

    await expect(loadDbSyncContext(tempDir)).rejects.toThrow(/no database `url` for postgres/);
  });

  it('throws when vertz.config.ts does not parse', async () => {
    await writeFile(join(tempDir, 'vertz.config.ts'), 'export const db = {;');

    await expect(loadDbSyncContext(tempDir)).rejects.toThrow('Failed to load vertz.config.ts');
  });

  it('throws when the db export has no valid dialect', async () => {
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export const db = { dialect: 'mysql', schema: './schema.ts' };`,
    );

    await expect(loadDbSyncContext(tempDir)).rejects.toThrow('unknown `dialect`');
  });

  it('throws when the db export has no schema', async () => {
    await writeFile(join(tempDir, 'vertz.config.ts'), `export const db = { dialect: 'sqlite' };`);

    await expect(loadDbSyncContext(tempDir)).rejects.toThrow('Missing `schema`');
  });

  it('throws without opening the database when the schema file fails to load', async () => {
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export const db = { dialect: 'sqlite', url: './app.db', schema: './missing.ts' };`,
    );

    await expect(loadDbSyncContext(tempDir)).rejects.toThrow('Failed to load the schema file');
    expect(existsSync(join(tempDir, 'app.db'))).toBe(false);
  });

  it('throws when the schema has no table definitions', async () => {
    await writeFile(join(tempDir, 'schema.ts'), 'export const setting = true;');
    await writeFile(
      join(tempDir, 'vertz.config.ts'),
      `export const db = { dialect: 'sqlite', url: './app.db', schema: './schema.ts' };`,
    );

    await expect(loadDbSyncContext(tempDir)).rejects.toThrow('No table definitions found');
  });
});

// ---------------------------------------------------------------------------
// createConnection — sqlite (better-sqlite3, via @vertz/db)
// ---------------------------------------------------------------------------

describe('createConnection', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = join(
      tmpdir(),
      `vertz-test-conn-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    await mkdir(tempDir, { recursive: true });
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('creates a working sqlite connection with queryFn and close', async () => {
    const dbPath = join(tempDir, 'test.db');

    const conn = await createConnection({ dialect: 'sqlite', url: `sqlite:${dbPath}`, schema: '' });

    await conn.queryFn('CREATE TABLE test_tbl (id INTEGER PRIMARY KEY, name TEXT)', []);
    await conn.queryFn('INSERT INTO test_tbl (id, name) VALUES (?, ?)', [1, 'alice']);
    const result = await conn.queryFn('SELECT * FROM test_tbl', []);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toEqual({ id: 1, name: 'alice' });
    expect(result.rowCount).toBe(1);

    // close should not throw
    await conn.close();
  });

  it('close prevents further queries on sqlite', async () => {
    const dbPath = join(tempDir, 'close-test.db');

    const conn = await createConnection({ dialect: 'sqlite', url: `sqlite:${dbPath}`, schema: '' });
    await conn.queryFn('CREATE TABLE t (id INTEGER)', []);
    await conn.close();

    // After close, querying should throw
    await expect(conn.queryFn('SELECT * FROM t', [])).rejects.toThrow();
  });

  it('binds $1, $2 placeholders to the params by number', async () => {
    const conn = await createConnection({
      dialect: 'sqlite',
      url: `sqlite:${join(tempDir, 'dollar.db')}`,
      schema: '',
    });
    await conn.queryFn('CREATE TABLE t (name TEXT, checksum TEXT)', []);

    await conn.queryFn('INSERT INTO t (name, checksum) VALUES ($1, $2)', ['0001_init.sql', 'abc']);
    const result = await conn.queryFn('SELECT * FROM t WHERE name = $1', ['0001_init.sql']);

    expect(result.rows).toEqual([{ name: '0001_init.sql', checksum: 'abc' }]);
    await conn.close();
  });

  it('applies every statement of a multi-statement migration', async () => {
    const conn = await createConnection({
      dialect: 'sqlite',
      url: `sqlite:${join(tempDir, 'multi.db')}`,
      schema: '',
    });

    const result = await conn.queryFn(
      'CREATE TABLE users (id TEXT PRIMARY KEY);\n\nCREATE TABLE posts (id TEXT PRIMARY KEY);',
      [],
    );
    const tables = await conn.queryFn(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      [],
    );

    expect(result).toEqual({ rows: [], rowCount: 0 });
    expect(tables.rows).toEqual([{ name: 'posts' }, { name: 'users' }]);
    await conn.close();
  });
});

// ---------------------------------------------------------------------------
// createConnection — postgres (via PGlite in-memory)
// ---------------------------------------------------------------------------

describe('createConnection (postgres)', () => {
  let pg: import('@electric-sql/pglite').PGlite;

  beforeAll(async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    pg = new PGlite();
  });

  afterAll(async () => {
    await pg.close();
  });

  it('creates a working postgres queryFn that executes SQL and returns rows', async () => {
    // Build a queryFn that delegates to PGlite, mimicking what createConnection does
    const queryFn = async (sql: string, params: readonly unknown[]) => {
      const result = await pg.query(sql, params as unknown[]);
      const rows = result.rows as Record<string, unknown>[];
      return { rows, rowCount: rows.length };
    };

    await queryFn(
      'CREATE TABLE IF NOT EXISTS pg_test (id SERIAL PRIMARY KEY, name TEXT NOT NULL)',
      [],
    );
    await queryFn('INSERT INTO pg_test (name) VALUES ($1)', ['alice']);
    const result = await queryFn('SELECT * FROM pg_test WHERE name = $1', ['alice']);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.name).toBe('alice');
    expect(result.rowCount).toBe(1);
  });

  it('handles parameterized queries correctly', async () => {
    const queryFn = async (sql: string, params: readonly unknown[]) => {
      const result = await pg.query(sql, params as unknown[]);
      const rows = result.rows as Record<string, unknown>[];
      return { rows, rowCount: rows.length };
    };

    await queryFn(
      'CREATE TABLE IF NOT EXISTS pg_params_test (id SERIAL PRIMARY KEY, value TEXT NOT NULL)',
      [],
    );
    await queryFn('INSERT INTO pg_params_test (value) VALUES ($1)', ['first']);
    await queryFn('INSERT INTO pg_params_test (value) VALUES ($1)', ['second']);

    const result = await queryFn('SELECT * FROM pg_params_test ORDER BY id', []);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]?.value).toBe('first');
    expect(result.rows[1]?.value).toBe('second');
  });

  it('returns empty rows for queries with no matches', async () => {
    const queryFn = async (sql: string, params: readonly unknown[]) => {
      const result = await pg.query(sql, params as unknown[]);
      const rows = result.rows as Record<string, unknown>[];
      return { rows, rowCount: rows.length };
    };

    const result = await queryFn('SELECT * FROM pg_test WHERE name = $1', ['nonexistent']);
    expect(result.rows).toHaveLength(0);
    expect(result.rowCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// createConnection — postgres error path
// ---------------------------------------------------------------------------

describe('createConnection without a postgres url', () => {
  it('throws instead of letting the driver fall back to the default database', async () => {
    await expect(createConnection({ dialect: 'postgres', url: '', schema: '' })).rejects.toThrow(
      /no database `url` for postgres/,
    );
  });
});

describe('createConnection (postgres — real import)', () => {
  it('creates postgres connection and exercises queryFn and close', async () => {
    // The postgres package IS available in this monorepo.
    // It creates a lazy client even for invalid URLs — errors only happen on query.
    const conn = await createConnection({
      dialect: 'postgres',
      url: 'postgres://invalid:5432/nonexistent',
      schema: '',
    });

    expect(typeof conn.queryFn).toBe('function');
    expect(typeof conn.close).toBe('function');

    // Exercise queryFn — will throw because the DB doesn't exist
    await expect(conn.queryFn('SELECT 1', [])).rejects.toThrow();

    // Exercise close — will fail but shouldn't throw uncaught
    try {
      await conn.close();
    } catch {
      // Expected — can't gracefully close a connection that never connected
    }
  });
});

describe('createConnection (postgres notices)', () => {
  afterEach(() => {
    vi.doUnmock('postgres');
  });

  it('does not print server notices such as "relation already exists, skipping"', async () => {
    const calls: unknown[][] = [];
    vi.doMock('postgres', () => ({
      default: (...args: unknown[]) => {
        calls.push(args);
        return { unsafe: async () => [], end: async () => {} };
      },
    }));

    await createConnection({ dialect: 'postgres', url: 'postgres://localhost/app', schema: '' });

    const options = calls[0]?.[1] as { onnotice?: (notice: unknown) => void } | undefined;
    expect(calls[0]?.[0]).toBe('postgres://localhost/app');
    expect(typeof options?.onnotice).toBe('function');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      options?.onnotice?.({ severity: 'NOTICE', message: 'relation already exists, skipping' });
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
