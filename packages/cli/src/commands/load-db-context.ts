import {
  access,
  readFile as fsReadFile,
  writeFile as fsWriteFile,
  mkdir,
  readdir,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type {
  Dialect,
  MigrationFile,
  MigrationQueryFn,
  ModelDef,
  SchemaSnapshot,
  TableDef,
} from '@vertz/db';
import {
  createSnapshot,
  defaultPostgresDialect,
  defaultSqliteDialect,
  parseMigrationName,
} from '@vertz/db';
import {
  createLocalSqliteDriver,
  NodeSnapshotStorage,
  sqliteMigrationQueryFn,
} from '@vertz/db/internals';
import { type EnvFileSet, withDevEnv } from '../dev-server/dev-env';
import type { DbCommandContext } from './db';

/** @internal — exported for test spying (avoids global vi.mock on 'jiti') */
export async function _importConfig(configPath: string): Promise<Record<string, unknown>> {
  const { createJiti } = await import('jiti');
  const jiti = createJiti(import.meta.url, { interopDefault: true });
  return jiti.import(configPath) as Promise<Record<string, unknown>>;
}

export interface DbConfig {
  dialect: 'sqlite' | 'postgres';
  url?: string;
  schema: string;
  migrationsDir?: string;
  snapshotPath?: string;
}

const DEFAULT_SQLITE_PATH = './app.db';

/** Adapter contract for the `postgres` package (runtime peer dependency). */
interface PostgresClient {
  unsafe: (query: string, params: unknown[]) => Promise<unknown[]>;
  end: () => Promise<void>;
}

export interface DbConnection {
  queryFn: MigrationQueryFn;
  close: () => Promise<void>;
}

export interface IntrospectContext {
  queryFn: MigrationQueryFn;
  dialect: Dialect;
  dialectName: 'sqlite' | 'postgres';
  close: () => Promise<void>;
}

/**
 * Reject a `url` that would make the driver pick some other database: `url` set to an
 * unset environment variable, or a Postgres config without one (postgres.js would fall
 * back to libpq defaults, i.e. the `postgres` database on localhost).
 */
function assertDbUrl(dbConfig: DbConfig): void {
  if ('url' in dbConfig && !dbConfig.url) throw emptyUrl(dbConfig.dialect);
  if (dbConfig.dialect === 'postgres' && !dbConfig.url) throw missingPostgresUrl();
}

function emptyUrl(dialect: DbConfig['dialect']): Error {
  return new Error(
    '`url` in the vertz.config.ts db export is empty. It usually reads an environment ' +
      'variable (url: process.env.DATABASE_URL): set it in .env or in the shell' +
      (dialect === 'sqlite' ? ', or remove `url` to use ./app.db.' : '.'),
  );
}

function missingPostgresUrl(): Error {
  return new Error(
    'The vertz.config.ts db export has no database `url` for postgres. Set it, e.g. ' +
      'url: process.env.DATABASE_URL with DATABASE_URL in .env or in the shell.',
  );
}

export interface LoadDbContextOptions {
  /**
   * Which .env files apply while `vertz.config.ts` is evaluated (the shell always wins).
   * Default: `development`, like `vertz dev`. `base` reads only `.env` and `.env.local`
   * (`vertz db deploy` and `vertz db status`).
   */
  env?: EnvFileSet;
}

/**
 * The context for the `vertz db` commands, from `vertz.config.ts` in the current directory.
 * The config is evaluated with the project's .env files applied (see `options.env`).
 */
export async function loadDbContext(options: LoadDbContextOptions = {}): Promise<DbCommandContext> {
  return withDevEnv(process.cwd(), loadDbContextInEnv, options.env);
}

async function loadDbContextInEnv(): Promise<DbCommandContext> {
  const configPath = resolve(process.cwd(), 'vertz.config.ts');

  // Load vertz.config.ts — catch missing file separately for a clear message
  let configModule: Record<string, unknown>;
  try {
    configModule = await _importConfig(configPath);
  } catch {
    try {
      await access(configPath);
    } catch {
      throw new Error(
        `Could not find vertz.config.ts in ${process.cwd()}. Create it with a db export:\n\n` +
          `  export const db = {\n` +
          `    dialect: 'sqlite',\n` +
          `    schema: './src/schema.ts',\n` +
          `  };\n`,
      );
    }
    throw new Error(
      `Failed to load vertz.config.ts: the file exists but could not be parsed. Check for syntax errors.`,
    );
  }

  const dbConfig = configModule.db as DbConfig | undefined;

  if (!dbConfig) {
    throw new Error(
      `No \`db\` export found in ${configPath}. Add a named export:\n\n` +
        `  export const db = {\n` +
        `    dialect: 'sqlite',\n` +
        `    schema: './src/schema.ts',\n` +
        `  };\n`,
    );
  }

  if (!dbConfig.dialect) {
    throw new Error('Missing `dialect` in db config (expected "sqlite" or "postgres")');
  }

  if (!dbConfig.schema) {
    throw new Error('Missing `schema` in db config (path to schema file)');
  }
  assertDbUrl(dbConfig);

  const cwd = process.cwd();
  const migrationsDir = resolve(cwd, dbConfig.migrationsDir ?? './migrations');
  const snapshotPath = dbConfig.snapshotPath
    ? resolve(cwd, dbConfig.snapshotPath)
    : join(migrationsDir, '_snapshot.json');

  // Load schema file — catch missing/broken file separately
  const schemaPath = resolve(cwd, dbConfig.schema);
  let schemaModule: Record<string, unknown>;
  try {
    schemaModule = await _importConfig(schemaPath);
  } catch {
    try {
      await access(schemaPath);
    } catch {
      throw new Error(
        `Schema file not found: ${schemaPath}. Check the \`schema\` path in your db config.`,
      );
    }
    throw new Error(`Failed to load schema file at ${schemaPath}. Check for syntax errors.`);
  }

  const entries = extractSchemaEntries(schemaModule);
  if (entries.length === 0) {
    throw new Error(
      `No table definitions found in ${schemaPath}. Export your tables as named exports:\n\n` +
        `  export const users = d.table('users', { ... });\n`,
    );
  }

  const currentSnapshot = createSnapshot(entries);

  const storage = new NodeSnapshotStorage();
  const savedSnapshot = await storage.load(snapshotPath);
  const previousSnapshot: SchemaSnapshot = savedSnapshot ?? { version: 1, tables: {}, enums: {} };

  const dialect: Dialect =
    dbConfig.dialect === 'sqlite' ? defaultSqliteDialect : defaultPostgresDialect;
  // TODO: consider lazy connection — dry-run modes don't need a DB connection
  const connection = await createConnection(dbConfig);

  const migrationFiles = await loadMigrationFiles(migrationsDir);
  const existingFiles = migrationFiles.map((f) => f.name);

  const writeFile = async (path: string, content: string) => {
    await mkdir(dirname(path), { recursive: true });
    await fsWriteFile(path, content, 'utf-8');
  };

  const readFile = (path: string) => fsReadFile(path, 'utf-8');

  return {
    queryFn: connection.queryFn,
    currentSnapshot,
    previousSnapshot,
    // Normalize null → undefined for stricter downstream typing
    savedSnapshot: savedSnapshot ?? undefined,
    migrationFiles,
    migrationsDir,
    existingFiles,
    dialect,
    writeFile,
    readFile,
    close: connection.close,
  };
}

/** Check if a module export looks like a TableDef (duck-typing on _name + _columns). */
function isTableDef(v: unknown): v is TableDef {
  return (
    v !== null &&
    typeof v === 'object' &&
    '_name' in v &&
    '_columns' in v &&
    typeof (v as Record<string, unknown>)._columns === 'object' &&
    (v as Record<string, unknown>)._columns !== null
  );
}

/** Check if a module export looks like a ModelDef (duck-typing on table + relations). */
function isModelDef(v: unknown): v is ModelDef {
  return (
    v !== null &&
    typeof v === 'object' &&
    'table' in v &&
    'relations' in v &&
    isTableDef((v as Record<string, unknown>).table)
  );
}

/**
 * Extract schema entries (ModelDef or TableDef) from a module's exports.
 * When both a bare TableDef and a ModelDef wrapping it are exported,
 * the ModelDef wins (deduplication by table name).
 */
export function extractSchemaEntries(module: Record<string, unknown>): (TableDef | ModelDef)[] {
  const models: ModelDef[] = [];
  const tables: TableDef[] = [];

  for (const value of Object.values(module)) {
    if (isModelDef(value)) {
      models.push(value);
    } else if (isTableDef(value)) {
      tables.push(value);
    }
  }

  // Deduplicate: if a ModelDef wraps a TableDef that's also exported, prefer the ModelDef
  const modelTableNames = new Set(models.map((m) => m.table._name));
  const dedupedTables = tables.filter((t) => !modelTableNames.has(t._name));

  return [...models, ...dedupedTables];
}

/** Parse a sqlite: URL into a file path. Handles sqlite:path, sqlite:///path, and bare paths. */
export function parseSqliteUrl(url: string | undefined): string {
  if (!url) return DEFAULT_SQLITE_PATH;
  if (!url.startsWith('sqlite:')) return url;
  const stripped = url.slice('sqlite:'.length);
  // sqlite:///absolute/path -> /absolute/path
  if (stripped.startsWith('///')) return stripped.slice(2);
  // sqlite://relative is ambiguous but handle gracefully
  if (stripped.startsWith('//')) return stripped.slice(2) || DEFAULT_SQLITE_PATH;
  return stripped || DEFAULT_SQLITE_PATH;
}

export async function createConnection(config: DbConfig): Promise<DbConnection> {
  if (config.dialect === 'sqlite') {
    // better-sqlite3 (an optional peer) is imported only here, when the driver opens,
    // so commands that never touch SQLite don't need the native module. A missing
    // install surfaces as @vertz/db's "npm install better-sqlite3" error.
    const driver = await createLocalSqliteDriver(parseSqliteUrl(config.url));
    // Migration files hold several statements: the migration query function runs those
    // as a script and everything else as a single query.
    return { queryFn: sqliteMigrationQueryFn(driver), close: () => driver.close() };
  }

  if (!config.url) throw missingPostgresUrl();
  const url = config.url;

  // Postgres — dynamic import because `postgres` is an optional peer dependency.
  // The type assertion avoids TS2307 when the package is not installed.
  let client: PostgresClient;
  try {
    const pg = (
      (await import(/* webpackIgnore: true */ 'postgres' as string)) as {
        default: (url: string, options: { onnotice: () => void }) => PostgresClient;
      }
    ).default;
    // postgres.js logs server notices by default; `CREATE TABLE IF NOT EXISTS` on the
    // migration history table would print one on every command.
    client = pg(url, { onnotice: () => {} });
  } catch (err) {
    throw new Error(
      'Failed to load the `postgres` package. Install it in your project:\n' +
        '  npm install postgres    # or: bun add postgres',
      { cause: err },
    );
  }
  const queryFn: MigrationQueryFn = async (query: string, params: readonly unknown[]) => {
    const result = await client.unsafe(query, params as unknown[]);
    const rows = Array.from(result) as Record<string, unknown>[];
    return { rows, rowCount: rows.length };
  };
  const close = async () => {
    await client.end();
  };
  return { queryFn, close };
}

export async function loadMigrationFiles(dir: string): Promise<MigrationFile[]> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || (!code && (error as Error).message?.includes('ENOENT'))) {
      return [];
    }
    throw error;
  }

  const files: MigrationFile[] = [];

  for (const filename of entries.filter((f) => f.endsWith('.sql'))) {
    const parsed = parseMigrationName(filename);
    if (!parsed) continue;

    const content = await fsReadFile(join(dir, filename), 'utf-8');
    files.push({
      name: parsed.name,
      sql: content,
      timestamp: parsed.timestamp,
    });
  }

  return files.sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * What the schema sync `vertz dev` runs before each server (re)start needs (see
 * `dev-server/db-sync.ts`): the schema as declared now and a connection to the database.
 */
export interface DbSyncContext {
  dialectName: 'sqlite' | 'postgres';
  dialect: Dialect;
  currentSnapshot: SchemaSnapshot;
  /**
   * The schema of the last migration (`migrations/_snapshot.json`), when there is one: the
   * sync leaves the renames `vertz db migrate` will write to it.
   */
  previousSnapshot?: SchemaSnapshot;
  queryFn: MigrationQueryFn;
  close: () => Promise<void>;
}

/**
 * Import a TypeScript module without jiti's module cache: `vertz dev` is a long-running
 * process and must see every edit to the config and the schema (and the files they import).
 * @internal — exported for tests
 */
export async function _importFresh(path: string): Promise<Record<string, unknown>> {
  const { createJiti } = await import('jiti');
  const jiti = createJiti(import.meta.url, {
    interopDefault: true,
    moduleCache: false,
    fsCache: false,
  });
  return jiti.import(path) as Promise<Record<string, unknown>>;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Load the `db` config from `<projectRoot>/vertz.config.ts` (the same config `vertz db push`
 * reads) for the dev schema sync. Returns `null` when there is no config file or it has no
 * `db` export: the project does not ask the CLI to manage its database. A SQLite path is
 * resolved from the project root.
 */
export async function loadDbSyncContext(projectRoot: string): Promise<DbSyncContext | null> {
  // The server process gets the project's .env files; the config must see the same values.
  return withDevEnv(projectRoot, () => loadDbSyncContextInEnv(projectRoot));
}

async function loadDbSyncContextInEnv(projectRoot: string): Promise<DbSyncContext | null> {
  const configPath = join(projectRoot, 'vertz.config.ts');
  try {
    await access(configPath);
  } catch {
    return null;
  }

  let configModule: Record<string, unknown>;
  try {
    configModule = await _importFresh(configPath);
  } catch (error) {
    throw new Error(`Failed to load vertz.config.ts: ${describeError(error)}`);
  }

  const dbConfig = configModule.db as DbConfig | undefined;
  if (!dbConfig) return null;
  if (dbConfig.dialect !== 'sqlite' && dbConfig.dialect !== 'postgres') {
    throw new Error('Missing or unknown `dialect` in the vertz.config.ts db export.');
  }
  if (!dbConfig.schema) {
    throw new Error('Missing `schema` in the vertz.config.ts db export (path to schema file).');
  }
  assertDbUrl(dbConfig);

  const schemaPath = resolve(projectRoot, dbConfig.schema);
  let schemaModule: Record<string, unknown>;
  try {
    schemaModule = await _importFresh(schemaPath);
  } catch (error) {
    throw new Error(`Failed to load the schema file ${schemaPath}: ${describeError(error)}`);
  }

  const entries = extractSchemaEntries(schemaModule);
  if (entries.length === 0) {
    throw new Error(`No table definitions found in ${schemaPath}.`);
  }
  const currentSnapshot = createSnapshot(entries);
  const migrationsDir = resolve(projectRoot, dbConfig.migrationsDir ?? './migrations');
  const snapshotPath = dbConfig.snapshotPath
    ? resolve(projectRoot, dbConfig.snapshotPath)
    : join(migrationsDir, '_snapshot.json');
  const previousSnapshot = (await new NodeSnapshotStorage().load(snapshotPath)) ?? undefined;

  // Open the connection only once the schema loaded (no leak on schema errors).
  const url =
    dbConfig.dialect === 'sqlite' && parseSqliteUrl(dbConfig.url) !== ':memory:'
      ? resolve(projectRoot, parseSqliteUrl(dbConfig.url))
      : dbConfig.url;
  const connection = await createConnection({ ...dbConfig, url });

  return {
    dialectName: dbConfig.dialect,
    dialect: dbConfig.dialect === 'sqlite' ? defaultSqliteDialect : defaultPostgresDialect,
    currentSnapshot,
    ...(previousSnapshot && { previousSnapshot }),
    queryFn: connection.queryFn,
    close: connection.close,
  };
}

/**
 * Lightweight context for db pull — only needs a DB connection, no schema file.
 * Supports CLI overrides for zero-config usage (--url/--dialect flags).
 */
export async function loadIntrospectContext(overrides?: {
  url?: string;
  dialect?: 'sqlite' | 'postgres';
}): Promise<IntrospectContext> {
  return withDevEnv(process.cwd(), () => loadIntrospectContextInEnv(overrides));
}

async function loadIntrospectContextInEnv(overrides?: {
  url?: string;
  dialect?: 'sqlite' | 'postgres';
}): Promise<IntrospectContext> {
  let dialectName: 'sqlite' | 'postgres';
  let url: string | undefined;

  if (overrides?.dialect && overrides?.url) {
    // Zero-config mode: use CLI flags directly
    dialectName = overrides.dialect;
    url = overrides.url;
  } else {
    // Config mode: load from vertz.config.ts
    const configPath = resolve(process.cwd(), 'vertz.config.ts');

    let configModule: Record<string, unknown>;
    try {
      configModule = await _importConfig(configPath);
    } catch {
      try {
        await access(configPath);
      } catch {
        throw new Error(
          'Could not find vertz.config.ts. Either create it or use --url and --dialect flags.',
        );
      }
      throw new Error('Failed to load vertz.config.ts: check for syntax errors.');
    }

    const dbConfig = configModule.db as DbConfig | undefined;
    if (!dbConfig?.dialect) {
      throw new Error(
        'No `dialect` found in vertz.config.ts db config. Use --dialect flag instead.',
      );
    }

    dialectName = overrides?.dialect ?? dbConfig.dialect;
    url = overrides?.url ?? dbConfig.url;
  }

  const dialect: Dialect = dialectName === 'sqlite' ? defaultSqliteDialect : defaultPostgresDialect;

  const connection = await createConnection({ dialect: dialectName, url, schema: '' });

  return {
    queryFn: connection.queryFn,
    dialect,
    dialectName,
    close: connection.close,
  };
}
