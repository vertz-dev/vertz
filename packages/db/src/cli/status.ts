import type { Result } from '@vertz/errors';
import type { Dialect } from '../dialect';
import { defaultPostgresDialect } from '../dialect';
import type {
  ChangeType,
  MigrationError,
  MigrationFile,
  MigrationQueryFn,
  SchemaSnapshot,
} from '../migration';
import { computeDiff, createMigrationRunner } from '../migration';
import { introspectPostgres, introspectSqlite, sqliteTypeAffinity } from '../migration/introspect';
import type { ColumnSnapshot } from '../migration/snapshot';
import { columnSqlType, isEnumType } from '../migration/sql-generator';
import { camelToSnake } from '../sql/casing';

export interface MigrateStatusOptions {
  queryFn: MigrationQueryFn;
  migrationFiles: MigrationFile[];
  currentSnapshot?: SchemaSnapshot;
  savedSnapshot?: SchemaSnapshot;
  dialect?: Dialect;
}

export interface MigrationInfo {
  name: string;
  checksum: string;
  appliedAt: Date;
}

export interface CodeChange {
  description: string;
  type: ChangeType;
  table?: string;
  column?: string;
}

export interface DriftEntry {
  description: string;
  type:
    | 'extra_table'
    | 'missing_table'
    | 'extra_column'
    | 'missing_column'
    | 'column_type_mismatch';
  table: string;
  column?: string;
}

export interface MigrateStatusResult {
  applied: MigrationInfo[];
  pending: string[];
  codeChanges: CodeChange[];
  drift: DriftEntry[];
}

function diffChangeToCodeChange(change: {
  type: ChangeType;
  table?: string;
  column?: string;
}): CodeChange {
  switch (change.type) {
    case 'table_added':
      return {
        description: `Added table '${change.table}'`,
        type: change.type,
        table: change.table,
      };
    case 'table_removed':
      return {
        description: `Removed table '${change.table}'`,
        type: change.type,
        table: change.table,
      };
    case 'column_added':
      return {
        description: `Added column '${change.column}' to table '${change.table}'`,
        type: change.type,
        table: change.table,
        column: change.column,
      };
    case 'column_removed':
      return {
        description: `Removed column '${change.column}' from table '${change.table}'`,
        type: change.type,
        table: change.table,
        column: change.column,
      };
    case 'column_altered':
      return {
        description: `Altered column '${change.column}' in table '${change.table}'`,
        type: change.type,
        table: change.table,
        column: change.column,
      };
    case 'column_renamed':
      return {
        description: `Renamed column in table '${change.table}'`,
        type: change.type,
        table: change.table,
      };
    case 'index_added':
      return {
        description: `Added index on table '${change.table}'`,
        type: change.type,
        table: change.table,
      };
    case 'index_removed':
      return {
        description: `Removed index on table '${change.table}'`,
        type: change.type,
        table: change.table,
      };
    case 'enum_added':
      return {
        description: `Added enum type`,
        type: change.type,
      };
    case 'enum_removed':
      return {
        description: `Removed enum type`,
        type: change.type,
      };
    case 'enum_altered':
      return {
        description: `Altered enum type`,
        type: change.type,
      };
  }
}

const POSTGRES_TYPE_ALIASES: Record<string, string> = {
  varchar: 'character varying',
  char: 'character',
  decimal: 'numeric',
  serial: 'integer',
  bigserial: 'bigint',
  int: 'integer',
  int4: 'integer',
  int8: 'bigint',
  float: 'double precision',
  float8: 'double precision',
  float4: 'real',
  bool: 'boolean',
  json: 'jsonb',
  timestamptz: 'timestamp with time zone',
  timestamp: 'timestamp without time zone',
  time: 'time without time zone',
};

/** `NUMERIC(10,2)` → `numeric`, `text[]` → `array`, then resolve aliases. */
function normalizePostgresType(type: string): string {
  const lower = type.toLowerCase().trim();
  if (lower.endsWith('[]') || lower === 'array') return 'array';
  const base = lower.replace(/\(.*\)$/, '').trim();
  return POSTGRES_TYPE_ALIASES[base] ?? base;
}

/** Does the live column have the type the generator creates for the declared column? */
export function sameColumnType(
  expected: ColumnSnapshot,
  actual: ColumnSnapshot,
  dialect: Dialect,
  enums: Record<string, string[]>,
): boolean {
  if (expected.type === actual.type) return true;
  if (dialect.name === 'sqlite') {
    return sqliteTypeAffinity(columnSqlType(expected, dialect, enums)) === actual.type;
  }
  if (isEnumType(expected, enums)) {
    return actual.udtName === camelToSnake(expected.type) || actual.type === expected.type;
  }
  if (actual.type === 'USER-DEFINED' && actual.udtName) {
    return normalizePostgresType(actual.udtName) === normalizePostgresType(expected.type);
  }
  return (
    normalizePostgresType(columnSqlType(expected, dialect, enums)) ===
    normalizePostgresType(actual.type)
  );
}

/**
 * Compare the schema with the live database. Tables and columns are matched by their
 * database (snake_case) names, and column types by the SQL type the migration generator
 * creates for them in `dialect` (default: Postgres).
 */
export function detectSchemaDrift(
  expected: SchemaSnapshot,
  actual: SchemaSnapshot,
  dialect: Dialect = defaultPostgresDialect,
): DriftEntry[] {
  const drift: DriftEntry[] = [];
  const expectedTables = new Map(
    Object.entries(expected.tables).map(([name, table]) => [camelToSnake(name), { name, table }]),
  );

  // Tables in DB but not in schema
  for (const tableName of Object.keys(actual.tables)) {
    if (!expectedTables.has(tableName)) {
      drift.push({
        description: `Table '${tableName}' exists in database but not in schema`,
        type: 'extra_table',
        table: tableName,
      });
    }
  }

  for (const [dbName, { name: tableName, table: expectedTable }] of expectedTables) {
    const actualTable = actual.tables[dbName];
    // Tables in schema but not in DB
    if (!actualTable) {
      drift.push({
        description: `Table '${tableName}' exists in schema but not in database`,
        type: 'missing_table',
        table: tableName,
      });
      continue;
    }

    const expectedColumns = new Map(
      Object.entries(expectedTable.columns).map(([name, col]) => [
        camelToSnake(name),
        { name, col },
      ]),
    );

    // Columns in DB but not in schema
    for (const colName of Object.keys(actualTable.columns)) {
      if (!expectedColumns.has(colName)) {
        drift.push({
          description: `Column '${colName}' exists in database table '${tableName}' but not in schema`,
          type: 'extra_column',
          table: tableName,
          column: colName,
        });
      }
    }

    for (const [dbColumn, { name: colName, col: expectedCol }] of expectedColumns) {
      const actualCol = actualTable.columns[dbColumn];
      // Columns in schema but not in DB
      if (!actualCol) {
        drift.push({
          description: `Column '${colName}' exists in schema table '${tableName}' but not in database`,
          type: 'missing_column',
          table: tableName,
          column: colName,
        });
        continue;
      }

      // Column type mismatches
      if (!sameColumnType(expectedCol, actualCol, dialect, expected.enums)) {
        drift.push({
          description: `Column '${colName}' in table '${tableName}' has type '${actualCol.type}' in database but '${expectedCol.type}' in schema`,
          type: 'column_type_mismatch',
          table: tableName,
          column: colName,
        });
      }
    }
  }

  return drift;
}

/**
 * Report the status of migrations: which are applied and which are pending.
 * Optionally detects code changes and database drift.
 */
export async function migrateStatus(
  options: MigrateStatusOptions,
): Promise<Result<MigrateStatusResult, MigrationError>> {
  const runner = createMigrationRunner({ dialect: options.dialect });
  const createResult = await runner.createHistoryTable(options.queryFn);
  if (!createResult.ok) {
    return createResult;
  }

  const appliedResult = await runner.getApplied(options.queryFn);
  if (!appliedResult.ok) {
    return appliedResult;
  }

  const applied = appliedResult.data;
  const pending = runner.getPending(options.migrationFiles, applied);

  // Code changes detection
  let codeChanges: CodeChange[] = [];
  if (options.savedSnapshot && options.currentSnapshot) {
    const diff = computeDiff(options.savedSnapshot, options.currentSnapshot);
    codeChanges = diff.changes.map(diffChangeToCodeChange);
  }

  // Database drift detection
  let drift: DriftEntry[] = [];
  if (options.dialect) {
    const introspect = options.dialect.name === 'sqlite' ? introspectSqlite : introspectPostgres;
    const actualSchema = await introspect(options.queryFn);
    const expectedSchema = options.savedSnapshot ?? options.currentSnapshot;
    if (expectedSchema) {
      drift = detectSchemaDrift(expectedSchema, actualSchema, options.dialect);
    }
  }

  return {
    ok: true,
    data: {
      applied: applied.map((a) => ({
        name: a.name,
        checksum: a.checksum,
        appliedAt: a.appliedAt,
      })),
      pending: pending.map((p) => p.name),
      codeChanges,
      drift,
    },
  };
}
