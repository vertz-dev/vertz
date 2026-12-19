/**
 * SQLite driver adapter — wraps Cloudflare D1 for use with createDb.
 *
 * Provides a DbDriver interface that wraps D1's prepare/bind/all/run API.
 */

import { JsonbParseError, JsonbValidationError } from '../errors';
import type { JsonbValidator } from '../schema/column';
import type { DbDriver } from './driver';
import { fromSqliteValue, toSqliteValue } from './sqlite-value-converter';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * D1 database binding interface.
 */
export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
}

/**
 * D1 prepared statement interface.
 */
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all(): Promise<{ results: unknown[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

/**
 * Per-column schema information consumed by the row-mapper on reads.
 *
 * The row-mapper accepts either a bare SQL type string (e.g. `'jsonb'`) or an
 * object carrying additional metadata like the optional `validator`. The string
 * form is a shortcut for `{ sqlType }` with no validator.
 */
export interface ColumnSchemaEntry {
  readonly sqlType: string;
  readonly validator?: JsonbValidator<unknown>;
}

/**
 * Table schema registry mapping table names to their column definitions.
 * Maps tableName → { columnName → columnType | ColumnSchemaEntry }.
 *
 * **Shortcut invariant:** the plain `string` form is equivalent to
 * `{ sqlType: string }` with no validator and no other metadata. If a future
 * contributor adds per-column read metadata beyond `validator`, both the
 * `ColumnSchemaEntry` interface and `buildTableSchema` must be updated so
 * the shortcut remains a no-metadata-lost alias.
 */
export type TableSchemaRegistry = Map<string, Record<string, string | ColumnSchemaEntry>>;

// ---------------------------------------------------------------------------
// Helper: Build table schema from table entries
// ---------------------------------------------------------------------------

import type { ColumnMetadata } from '../schema/column';
import type { ModelEntry } from '../schema/inference';

/**
 * Builds a table schema registry from table entries.
 * Stores `sqlType` as a string shortcut when there's no per-column validator,
 * or a full `ColumnSchemaEntry` when a validator is attached.
 */
export function buildTableSchema<TModels extends Record<string, ModelEntry>>(
  models: TModels,
): TableSchemaRegistry {
  const registry: TableSchemaRegistry = new Map();

  for (const [, entry] of Object.entries(models)) {
    const tableName = entry.table._name;
    const columnTypes: Record<string, string | ColumnSchemaEntry> = {};

    for (const [colName, colBuilder] of Object.entries(entry.table._columns)) {
      const meta = (colBuilder as unknown as { _meta: ColumnMetadata })._meta;
      if (meta.validator !== undefined) {
        columnTypes[colName] = { sqlType: meta.sqlType, validator: meta.validator };
      } else {
        columnTypes[colName] = meta.sqlType;
      }
    }

    registry.set(tableName, columnTypes);
  }

  return registry;
}

function readSqlType(entry: string | ColumnSchemaEntry): string {
  return typeof entry === 'string' ? entry : entry.sqlType;
}

function readValidator(entry: string | ColumnSchemaEntry): JsonbValidator<unknown> | undefined {
  return typeof entry === 'string' ? undefined : entry.validator;
}

/**
 * Convert one row's values using per-column schema. Parse JSONB cells, run
 * validators when present, and enrich `JsonbParseError` / `JsonbValidationError`
 * with `table` / `column` context that `fromSqliteValue` can't know on its own.
 *
 * Known limitation: `extractTableName` at the driver level uses the first FROM
 * / INSERT INTO / UPDATE / DELETE FROM match, so for a JOIN like
 * `SELECT ... FROM a JOIN b ...` the enriched table will always be the one
 * named after the top-level verb. Accurate attribution on joins is tracked
 * as a separate follow-up and falls outside this phase's scope.
 */
function convertRowWithSchema<T>(
  row: Record<string, unknown>,
  schema: Record<string, string | ColumnSchemaEntry>,
  tableName: string,
): T {
  const converted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    const entry = schema[key];
    if (entry === undefined) {
      converted[key] = value;
      continue;
    }
    const sqlType = readSqlType(entry);
    let next: unknown;
    try {
      next = fromSqliteValue(value, sqlType);
    } catch (err) {
      if (err instanceof JsonbParseError) {
        throw new JsonbParseError({
          columnType: err.columnType,
          // Preserve any enrichment upstream may already have applied;
          // only fall back to this call's context when unset.
          table: err.table ?? tableName,
          column: err.column ?? key,
          cause: err.cause,
        });
      }
      throw err;
    }
    const validator = readValidator(entry);
    if (validator !== undefined && next !== null) {
      try {
        next = validator.parse(next);
      } catch (cause) {
        throw new JsonbValidationError({ table: tableName, column: key, value: next, cause });
      }
    }
    converted[key] = next;
  }
  return converted as T;
}

// ---------------------------------------------------------------------------
// Helper: Extract table name from SQL query
// ---------------------------------------------------------------------------

/**
 * Extracts the table name from a SQL query.
 * Handles SELECT, INSERT, UPDATE, DELETE statements.
 */
function extractTableName(sql: string): string | null {
  // SELECT ... FROM tablename
  const fromMatch = sql.match(/\bFROM\s+"?([a-zA-Z_][a-zA-Z0-9_]*)"?/i);
  if (fromMatch) {
    return fromMatch[1]!.toLowerCase();
  }

  // INSERT INTO tablename
  const insertMatch = sql.match(/\bINSERT\s+INTO\s+"?([a-zA-Z_][a-zA-Z0-9_]*)"?/i);
  if (insertMatch) {
    return insertMatch[1]!.toLowerCase();
  }

  // UPDATE tablename
  const updateMatch = sql.match(/\bUPDATE\s+"?([a-zA-Z_][a-zA-Z0-9_]*)"?/i);
  if (updateMatch) {
    return updateMatch[1]!.toLowerCase();
  }

  // DELETE FROM tablename
  const deleteMatch = sql.match(/\bDELETE\s+FROM\s+"?([a-zA-Z_][a-zA-Z0-9_]*)"?/i);
  if (deleteMatch) {
    return deleteMatch[1]!.toLowerCase();
  }

  return null;
}

// ---------------------------------------------------------------------------
// Driver interface
// ---------------------------------------------------------------------------

export interface SqliteDriver extends DbDriver {
  /** Check connection health (runs SELECT 1). */
  isHealthy(): Promise<boolean>;
}

// ---------------------------------------------------------------------------
// createSqliteDriver — factory
// ---------------------------------------------------------------------------

/**
 * Create a SQLite driver from a D1 database binding.
 *
 * @param d1 - D1 database binding
 * @param tableSchema - Optional table schema registry for value conversion
 * @returns A SqliteDriver with query, execute, close, and isHealthy methods
 */
export function createSqliteDriver(
  d1: D1Database,
  tableSchema?: TableSchemaRegistry,
): SqliteDriver {
  const query = async <T>(sql: string, params?: unknown[]): Promise<T[]> => {
    const prepared = d1.prepare(sql);
    const bound = params ? prepared.bind(...params) : prepared;
    const result = await bound.all();

    // Convert values using table schema if available
    if (tableSchema && result.results.length > 0) {
      const tableName = extractTableName(sql);
      if (tableName) {
        const schema = tableSchema.get(tableName);
        if (schema) {
          return result.results.map((row) =>
            convertRowWithSchema<T>(row as Record<string, unknown>, schema, tableName),
          );
        }
      }
    }

    return result.results as T[];
  };

  const execute = async (sql: string, params?: unknown[]): Promise<{ rowsAffected: number }> => {
    const prepared = d1.prepare(sql);
    const bound = params ? prepared.bind(...params) : prepared;
    const result = await bound.run();
    return { rowsAffected: result.meta.changes };
  };

  return {
    query,
    execute,
    close: async () => {
      // D1 doesn't require explicit closing
      // This is a no-op for compatibility with DbDriver interface
    },
    isHealthy: async () => {
      try {
        await query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Local SQLite database interface (better-sqlite3)
// ---------------------------------------------------------------------------

interface LocalSqliteDatabase {
  prepare(sql: string): {
    /** False for statements that return no rows (DDL, writes without RETURNING). */
    readonly reader: boolean;
    all(...params: unknown[]): Record<string, unknown>[];
    run(...params: unknown[]): { changes: number };
  };
  exec(sql: string): void;
  close(): void;
  /** better-sqlite3: whether a transaction is open. */
  readonly inTransaction?: boolean;
}

// ---------------------------------------------------------------------------
// resolveLocalSqliteDatabase — resolve better-sqlite3
// ---------------------------------------------------------------------------

/**
 * Open a local SQLite database with better-sqlite3 (an optional peer dependency).
 *
 * @param dbPath - Path to SQLite file, or ':memory:' for in-memory
 * @param importFn - Optional import function for testing (defaults to dynamic import)
 * @returns A LocalSqliteDatabase instance
 */
export async function resolveLocalSqliteDatabase(
  dbPath: string,
  importFn?: (mod: string) => unknown,
): Promise<LocalSqliteDatabase> {
  // Use provided import function (for testing) or dynamic import
  const loadModule = importFn ?? ((mod: string) => import(mod));

  try {
    const mod = (await loadModule('better-sqlite3')) as Record<string, unknown>;
    // Handle ESM interop: import() may return { default: Constructor } or Constructor
    const Database = (typeof mod === 'function' ? mod : mod.default) as new (
      path: string,
    ) => LocalSqliteDatabase;
    return new Database(dbPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to initialize SQLite database at "${dbPath}".\n` +
        `  better-sqlite3 error: ${message}\n\n` +
        'Local SQLite needs the better-sqlite3 package: npm install better-sqlite3',
    );
  }
}

// ---------------------------------------------------------------------------
// Parameter binding
// ---------------------------------------------------------------------------

/**
 * String literals, quoted identifiers ("x", `x`, [x]) and comments: never placeholders or
 * statement separators.
 */
const NON_CODE_SQL =
  /'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g;
const DOLLAR_PLACEHOLDER = /\$(\d+)/g;

/**
 * Turn positional params into better-sqlite3 arguments.
 *
 * The `sql` tag, `db.query()` and the auth stores emit Postgres-style `$1, $2`
 * placeholders. SQLite treats `$1` as a *named* parameter, so better-sqlite3
 * rejects positional values for it ("Too many parameter values were provided").
 * Binding an object keyed by number (`{ 1: a, 2: b }`) matches each `$N` by its
 * number, which also handles repeated and out-of-order placeholders.
 * Plain `?` placeholders keep positional binding.
 */
function toBindArgs(sql: string, params: unknown[] | undefined): unknown[] {
  if (!params || params.length === 0) return [];
  if (!sql.includes('$')) return params;
  let highest = 0;
  for (const match of sql.replace(NON_CODE_SQL, '').matchAll(DOLLAR_PLACEHOLDER)) {
    highest = Math.max(highest, Number(match[1]));
  }
  if (highest === 0) return params;
  // better-sqlite3 ignores unused named values; positional binding rejects extras, so do
  // the same here. A missing value is rejected by better-sqlite3 itself.
  if (params.length > highest) {
    throw new RangeError('Too many parameter values were provided');
  }
  const named: Record<number, unknown> = {};
  params.forEach((value, index) => {
    named[index + 1] = value;
  });
  return [named];
}

/** better-sqlite3's error when `prepare()` gets more than one statement. */
function isMultiStatementError(error: unknown): boolean {
  return error instanceof RangeError && error.message.includes('more than one statement');
}

/**
 * Whether `sql` holds more than one statement (a `;` followed by more SQL, outside string
 * literals, quoted identifiers and comments). A trigger body counts as several.
 */
function isScript(sql: string): boolean {
  return /;\s*[^\s;]/.test(sql.replace(NON_CODE_SQL, ' '));
}

/** A local SQLite driver, which can also run multi-statement scripts. */
export interface LocalSqliteDriver extends SqliteDriver {
  /** Runs a script of one or more statements (e.g. a migration file). Takes no params. */
  exec(sql: string): Promise<void>;
}

/**
 * The migration runner's query function over a local SQLite driver. Migration files hold
 * several statements, which `query()` rejects (better-sqlite3 prepares one statement at a
 * time): a param-less script runs through `exec()`, anything else through `query()`.
 */
export function sqliteMigrationQueryFn(
  driver: LocalSqliteDriver,
): (
  sql: string,
  params: readonly unknown[],
) => Promise<{ rows: Record<string, unknown>[]; rowCount: number }> {
  return async (sql, params) => {
    if (params.length === 0 && isScript(sql)) {
      await driver.exec(sql);
      return { rows: [], rowCount: 0 };
    }
    const rows = await driver.query<Record<string, unknown>>(sql, [...params]);
    return { rows, rowCount: rows.length };
  };
}

// ---------------------------------------------------------------------------
// createLocalSqliteDriver — factory for better-sqlite3
// ---------------------------------------------------------------------------

/**
 * Create a SQLite driver from a local file path using better-sqlite3.
 *
 * @param dbPath - Path to SQLite file, or ':memory:' for in-memory
 * @param tableSchema - Optional table schema registry for value conversion
 * @returns A SqliteDriver with query, execute, close, and isHealthy methods
 */
export async function createLocalSqliteDriver(
  dbPath: string,
  tableSchema?: TableSchemaRegistry,
): Promise<LocalSqliteDriver> {
  // Dynamic import to avoid crashing Cloudflare Workers
  // (this function is only called for local SQLite, never on Workers)
  const fs = await import('node:fs');
  const path = await import('node:path');

  // Auto-create parent directories for file-based paths
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (dir && dir !== '.' && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = await resolveLocalSqliteDatabase(dbPath);

  // Enforce FK constraints declared in CREATE TABLE. SQLite's upstream default
  // is OFF; better-sqlite3 happens to compile with it ON, but
  // relying on that would silently regress autoApply FK enforcement on any
  // backend that ships with the library's default.
  db.exec('PRAGMA foreign_keys = ON');

  // Enable WAL mode for file-based paths (not :memory:)
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
  }

  const convertParams = (params?: unknown[]): unknown[] | undefined => {
    if (!params) return params;
    return params.map(toSqliteValue);
  };

  const convertRow = <T>(row: Record<string, unknown>, sql: string): T => {
    if (!tableSchema) return row as T;

    const tableName = extractTableName(sql);
    if (!tableName) return row as T;

    const schema = tableSchema.get(tableName);
    if (!schema) return row as T;

    return convertRowWithSchema<T>(row, schema, tableName);
  };

  const query = async <T>(sql: string, params?: unknown[]): Promise<T[]> => {
    const args = toBindArgs(sql, convertParams(params));
    let stmt: ReturnType<LocalSqliteDatabase['prepare']>;
    try {
      stmt = db.prepare(sql);
    } catch (error) {
      if (isMultiStatementError(error)) {
        throw new RangeError(
          'query() runs one statement, but the SQL holds more than one statement. ' +
            'Run a multi-statement script (e.g. a migration file) with exec().',
          { cause: error },
        );
      }
      throw error;
    }
    // better-sqlite3 throws on .all() for statements that return no rows.
    if (!stmt.reader) {
      stmt.run(...args);
      return [];
    }
    const rows = stmt.all(...args);
    return rows.map((row) => convertRow<T>(row as Record<string, unknown>, sql));
  };

  const execute = async (sql: string, params?: unknown[]): Promise<{ rowsAffected: number }> => {
    const stmt = db.prepare(sql);
    const result = stmt.run(...toBindArgs(sql, convertParams(params)));
    return { rowsAffected: result.changes };
  };

  return {
    query,
    execute,
    exec: async (sql: string) => {
      try {
        db.exec(sql);
      } catch (error) {
        // A script stops at its first failing statement. Don't leave its transaction open
        // (later statements would join it) or foreign keys off (a table rebuild turns them
        // off around its transaction).
        if (db.inTransaction) db.exec('ROLLBACK');
        db.exec('PRAGMA foreign_keys = ON');
        throw error;
      }
    },
    close: async () => {
      db.close();
    },
    isHealthy: async () => {
      try {
        await query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },
  };
}
