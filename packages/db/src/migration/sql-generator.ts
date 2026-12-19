import type { Dialect } from '../dialect';
import type { ColumnTypeMeta } from '../dialect/types';
import { defaultPostgresDialect, defaultSqliteDialect } from '../dialect';
import { camelToSnake } from '../sql/casing';
import type { DiffChange } from './differ';
import type { ColumnSnapshot, IndexSnapshot, SchemaSnapshot, TableSnapshot } from './snapshot';
import { validateColumns, validateIndexes } from './validate-indexes';

/**
 * Context needed by the SQL generator to produce full DDL.
 */
export interface SqlGeneratorContext {
  tables?: Record<string, TableSnapshot>;
  enums?: Record<string, string[]>;
}

/**
 * Escape a string value for use in a SQL single-quoted literal.
 * Doubles internal single quotes to prevent SQL injection.
 */
function escapeSqlString(value: string): string {
  return value.replace(/'/g, "''");
}

/**
 * Detect if a column type is an enum type (starts with underscore prefix in snapshot or is in enums).
 */
export function isEnumType(col: ColumnSnapshot, enums?: Record<string, string[]>): boolean {
  const typeLower = col.type.toLowerCase();
  // Check if the type name matches any enum name (case-insensitive)
  if (enums) {
    for (const enumName of Object.keys(enums)) {
      if (typeLower === enumName.toLowerCase() || typeLower === enumName) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Get enum values for a column type.
 * Callers must guard with `isEnumType()` first — this always finds a match
 * when the column type is a known enum.
 */
function getEnumValues(col: ColumnSnapshot, enums: Record<string, string[]>): string[] {
  for (const [enumName, values] of Object.entries(enums)) {
    if (col.type.toLowerCase() === enumName.toLowerCase() || col.type === enumName) {
      return values;
    }
  }
  // Unreachable when callers guard with isEnumType()
  return [];
}

/**
 * The SQL type the generator gives a column in `dialect` (`TEXT`, `uuid`, `NUMERIC(10,2)`, ...).
 */
export function columnSqlType(
  col: ColumnSnapshot,
  dialect: Dialect,
  enums?: Record<string, string[]>,
): string {
  if (isEnumType(col, enums)) {
    // SQLite: TEXT with a CHECK constraint (see columnDef). Postgres: the enum type, named
    // like CREATE TYPE names it.
    return dialect.name === 'sqlite'
      ? dialect.mapColumnType('text')
      : `"${camelToSnake(col.type)}"`;
  }

  // Build ColumnTypeMeta from snapshot fields for parameterized types
  const hasMeta =
    col.dimensions != null || col.length != null || col.precision != null || col.scale != null;
  const meta: ColumnTypeMeta | undefined = hasMeta
    ? {
        ...(col.dimensions != null && { dimensions: col.dimensions }),
        ...(col.length != null && { length: col.length }),
        ...(col.precision != null && { precision: col.precision }),
        ...(col.scale != null && { scale: col.scale }),
      }
    : undefined;

  // Use dialect's type mapping
  // For backward compatibility:
  // - PostgresDialect with lowercase types preserves them as-is
  // - SQLiteDialect always applies mapping (uuid->TEXT, boolean->INTEGER, etc.)
  // - Uppercase types are normalized and mapped via dialect
  // - Parameterized types (vector, varchar, decimal) always go through dialect.mapColumnType()
  if (dialect.name === 'postgres' && col.type === col.type.toLowerCase() && !hasMeta) {
    // PostgresDialect with lowercase type (no params) - preserve as-is for backward compatibility
    return col.type;
  }
  // Apply dialect mapping:
  // - For SQLite: maps all types (UUID->TEXT, BOOLEAN->INTEGER, etc.)
  // - For Postgres with uppercase types: normalize and map
  // - For parameterized types: pass meta for dimensions/length/precision
  return dialect.mapColumnType(normalizeColumnType(col.type), meta);
}

/** The key of the column's enum in `enums` (callers guard with `isEnumType()`). */
function enumNameOf(col: ColumnSnapshot, enums: Record<string, string[]>): string {
  return (
    Object.keys(enums).find(
      (name) => name === col.type || name.toLowerCase() === col.type.toLowerCase(),
    ) ?? col.type
  );
}

/**
 * Generate the SQL column definition string for a column.
 */
function columnDef(
  name: string,
  col: ColumnSnapshot,
  dialect: Dialect,
  enums?: Record<string, string[]>,
): string {
  const snakeName = camelToSnake(name);
  const sqlType = columnSqlType(col, dialect, enums);

  let checkConstraint: string | undefined;
  if (isEnumType(col, enums) && enums && dialect.name === 'sqlite') {
    const enumValues = getEnumValues(col, enums);
    if (enumValues.length > 0) {
      const escapedValues = enumValues.map((v) => `'${escapeSqlString(v)}'`).join(', ');
      checkConstraint = `CHECK("${snakeName}" IN (${escapedValues}))`;
    }
  }

  const parts: string[] = [`"${snakeName}" ${sqlType}`];

  // Add CHECK constraint for SQLite enums
  if (checkConstraint) {
    parts.push(checkConstraint);
  }

  if (!col.nullable) {
    parts.push('NOT NULL');
  }

  if (col.unique) {
    parts.push('UNIQUE');
  }

  if (col.default !== undefined) {
    parts.push(`DEFAULT ${renderDefaultExpr(col.default, dialect)}`);
  }

  return parts.join(' ');
}

/**
 * Translate a dialect-agnostic default expression (as stored in the snapshot)
 * into dialect-specific SQL. SQLite has no `now()` function — we use
 * `datetime('now')` — and stores booleans as integers.
 */
export function renderDefaultExpr(expr: string, dialect: Dialect): string {
  if (dialect.name === 'sqlite') {
    if (expr === 'now()' || expr.toUpperCase() === 'CURRENT_TIMESTAMP') {
      return `(${dialect.now()})`;
    }
    if (expr === 'true') return '1';
    if (expr === 'false') return '0';
  }
  return expr;
}

/**
 * Normalize column type to generic vertz type for dialect mapping.
 * E.g., 'UUID' -> 'uuid', 'TIMESTAMPTZ' -> 'timestamp'
 */
function normalizeColumnType(type: string): string {
  const typeUpper = type.toUpperCase();
  const typeMap: Record<string, string> = {
    UUID: 'uuid',
    TEXT: 'text',
    INTEGER: 'integer',
    SERIAL: 'serial',
    BOOLEAN: 'boolean',
    TIMESTAMPTZ: 'timestamp',
    TIMESTAMP: 'timestamp',
    'DOUBLE PRECISION': 'float',
    JSONB: 'json',
    JSON: 'json',
    NUMERIC: 'decimal',
    REAL: 'float',
    VARCHAR: 'varchar',
  };
  return typeMap[typeUpper] || type.toLowerCase();
}

/**
 * Build a CREATE TABLE statement (optionally `IF NOT EXISTS`) including
 * column defs, table-level PRIMARY KEY, and inline FOREIGN KEY constraints.
 */
function buildCreateTableSql(
  tableName: string,
  table: TableSnapshot,
  dialect: Dialect,
  enums: Record<string, string[]> | undefined,
  ifNotExists: boolean,
): string {
  const snakeTable = camelToSnake(tableName);
  const cols: string[] = [];
  const primaryKeys: string[] = [];

  for (const [colName, col] of Object.entries(table.columns)) {
    cols.push(`  ${columnDef(colName, col, dialect, enums)}`);
    if (col.primary) {
      primaryKeys.push(`"${camelToSnake(colName)}"`);
    }
  }

  if (primaryKeys.length > 0) {
    cols.push(`  PRIMARY KEY (${primaryKeys.join(', ')})`);
  }

  for (const fk of table.foreignKeys) {
    const fkCol = camelToSnake(fk.column);
    const fkTarget = camelToSnake(fk.targetTable);
    const fkTargetCol = camelToSnake(fk.targetColumn);
    cols.push(`  FOREIGN KEY ("${fkCol}") REFERENCES "${fkTarget}" ("${fkTargetCol}")`);
  }

  const prefix = ifNotExists ? 'CREATE TABLE IF NOT EXISTS' : 'CREATE TABLE';
  return `${prefix} "${snakeTable}" (\n${cols.join(',\n')}\n);`;
}

/**
 * Build a CREATE INDEX statement (optionally `IF NOT EXISTS`) for a snapshot
 * index entry. Applies dialect-specific USING / WITH / WHERE clauses.
 */
function buildCreateIndexSql(
  tableName: string,
  idx: IndexSnapshot,
  dialect: Dialect,
  ifNotExists: boolean,
): string {
  const snakeTable = camelToSnake(tableName);
  const idxColsStr = idx.opclass
    ? idx.columns.map((c) => `"${camelToSnake(c)}" ${idx.opclass}`).join(', ')
    : idx.columns.map((c) => `"${camelToSnake(c)}"`).join(', ');
  const idxName =
    idx.name ?? `idx_${snakeTable}_${idx.columns.map((c) => camelToSnake(c)).join('_')}`;
  const unique = idx.unique ? 'UNIQUE ' : '';
  const using = idx.type && dialect.name === 'postgres' ? ` USING ${idx.type}` : '';
  const withParts: string[] = [];
  if (idx.m != null) withParts.push(`m = ${idx.m}`);
  if (idx.efConstruction != null) withParts.push(`ef_construction = ${idx.efConstruction}`);
  if (idx.lists != null) withParts.push(`lists = ${idx.lists}`);
  const withClause = withParts.length > 0 ? ` WITH (${withParts.join(', ')})` : '';
  const where = idx.where ? ` WHERE ${idx.where}` : '';
  const prefix = ifNotExists ? `CREATE ${unique}INDEX IF NOT EXISTS` : `CREATE ${unique}INDEX`;
  return `${prefix} "${idxName}" ON "${snakeTable}"${using} (${idxColsStr})${withClause}${where};`;
}

/**
 * `CREATE TYPE ... AS ENUM`, skipped when the type already exists (Postgres has no
 * `CREATE TYPE IF NOT EXISTS`): the dev sync, `db push` and `db migrate` can meet a type
 * another of them created.
 */
function createEnumTypeSql(enumName: string, values: string[]): string {
  const valuesStr = values.map((v) => `'${escapeSqlString(v)}'`).join(', ');
  return (
    `DO $$ BEGIN\n  CREATE TYPE "${camelToSnake(enumName)}" AS ENUM (${valuesStr});\n` +
    'EXCEPTION WHEN duplicate_object THEN NULL;\nEND $$;'
  );
}

/** A literal SQLite accepts as an `ALTER TABLE ... ADD COLUMN` default. */
const SQLITE_CONSTANT_DEFAULT =
  /^(?:[-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?|'(?:[^']|'')*'|NULL|TRUE|FALSE)$/i;

/** Why SQLite's `ALTER TABLE ... ADD COLUMN` cannot add a column, and what to do instead. */
export interface SqliteAddColumnLimit {
  reason: string;
  hint: string;
}

/**
 * Why SQLite's `ALTER TABLE ... ADD COLUMN` cannot add `col` to the existing `table`, or
 * `undefined` when it can (https://sqlite.org/lang_altertable.html#altertabaddcol). Vertz
 * never rebuilds a table to add such a column.
 *
 * A NOT NULL column without a default only fails on a table with rows (on every database),
 * so it is reported only when `tableHasRows` is set.
 */
export function sqliteAddColumnLimit(
  columnName: string,
  col: ColumnSnapshot,
  table: TableSnapshot,
  options: { tableHasRows?: boolean } = {},
): SqliteAddColumnLimit | undefined {
  if (col.primary) {
    return {
      reason: 'it is a PRIMARY KEY column',
      hint: 'a primary key can only be declared when the table is created',
    };
  }
  if (col.unique) {
    return {
      reason: 'it is UNIQUE',
      hint: `declare it without .unique() and add a unique index, d.index('${columnName}', { unique: true }) (make it .nullable() if the table has rows)`,
    };
  }
  if (
    col.default !== undefined &&
    !SQLITE_CONSTANT_DEFAULT.test(renderDefaultExpr(col.default, defaultSqliteDialect))
  ) {
    return {
      reason: `its default (${col.default}) is not a constant (.default('now') and .autoUpdate() use one)`,
      hint: 'declare it .nullable() without that default and set the value when you write rows, or give it a constant default',
    };
  }
  const hasForeignKey = table.foreignKeys.some((fk) => fk.column === columnName);
  if (hasForeignKey && col.default !== undefined && col.default.toUpperCase() !== 'NULL') {
    return {
      reason: 'it has a foreign key and a default other than NULL',
      hint: 'declare it .nullable() without a default',
    };
  }
  if (options.tableHasRows && !col.nullable && col.default === undefined) {
    return {
      reason: 'it is NOT NULL without a default and the table has rows',
      hint: 'give it a .default(...) or make it .nullable()',
    };
  }
  return undefined;
}

/**
 * Generate idempotent bootstrap DDL from a schema snapshot.
 *
 * Emits `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` statements
 * for every table in the snapshot, including table-level PRIMARY KEY, inline
 * FOREIGN KEY constraints, and CHECK constraints for enum columns (SQLite).
 *
 * Each statement is returned separately so drivers that prepare statements
 * individually (like bun:sqlite) can execute them one at a time.
 */
export function generateBootstrapSql(
  snapshot: SchemaSnapshot,
  dialect: Dialect = defaultPostgresDialect,
): string[] {
  const statements: string[] = [];
  const enums = snapshot.enums;
  const emittedEnumTypes = new Set<string>();

  for (const [tableName, table] of Object.entries(snapshot.tables)) {
    // Postgres: emit CREATE TYPE ... AS ENUM before the table that references it.
    if (dialect.name === 'postgres') {
      for (const col of Object.values(table.columns)) {
        if (!isEnumType(col, enums)) continue;
        const enumSnakeName = camelToSnake(col.type);
        if (emittedEnumTypes.has(enumSnakeName)) continue;
        const values = getEnumValues(col, enums);
        if (values.length === 0) continue;
        statements.push(createEnumTypeSql(enumNameOf(col, enums), values));
        emittedEnumTypes.add(enumSnakeName);
      }
    }

    statements.push(buildCreateTableSql(tableName, table, dialect, enums, true));

    for (const idx of table.indexes) {
      statements.push(buildCreateIndexSql(tableName, idx, dialect, true));
    }
  }

  return statements;
}

/** A database object a migration statement creates (database, i.e. snake_case, names). */
export type CreatedObject =
  | { kind: 'table'; table: string }
  | { kind: 'column'; table: string; column: string }
  | { kind: 'index'; table: string; name: string; columns: string[]; unique: boolean }
  | { kind: 'enum'; name: string }
  | { kind: 'enumValue'; name: string; value: string };

/** One statement of a generated migration. */
export interface MigrationStatement {
  sql: string;
  /**
   * What the statement only adds. `vertz db migrate` skips it on a development database
   * that already has the object (the dev sync added it). Statements without it (drops,
   * renames, alters) always run.
   */
  creates?: CreatedObject;
  /**
   * The column a `RENAME COLUMN` statement renames (database names). `vertz db migrate` skips
   * it on a development database where `from` is gone and `to` already exists.
   */
  renames?: { table: string; from: string; to: string };
}

/**
 * Generate migration SQL from a set of diff changes.
 */
export function generateMigrationSql(
  changes: DiffChange[],
  ctx?: SqlGeneratorContext,
  dialect: Dialect = defaultPostgresDialect,
): string {
  return generateMigrationStatements(changes, ctx, dialect)
    .map((statement) => statement.sql)
    .join('\n\n');
}

/**
 * The statements of the migration for `changes`, in order. Joined with blank lines they are
 * the migration file (`generateMigrationSql`).
 */
export function generateMigrationStatements(
  changes: DiffChange[],
  ctx?: SqlGeneratorContext,
  dialect: Dialect = defaultPostgresDialect,
): MigrationStatement[] {
  const statements: MigrationStatement[] = [];
  const add = (sql: string, tags: CreatedObject | Omit<MigrationStatement, 'sql'> = {}): void => {
    const tag = 'kind' in tags ? { creates: tags } : tags;
    statements.push({ sql, ...tag });
  };
  const tables = ctx?.tables;
  const enums = ctx?.enums;

  // Emit warnings for unsupported features
  if (tables) {
    const indexWarnings = validateIndexes(tables, dialect.name);
    const columnWarnings = validateColumns(tables, dialect.name);
    for (const warning of [...indexWarnings, ...columnWarnings]) {
      console.warn(warning);
    }
  }

  // Postgres enum types come first: new tables and columns may use them, and a new value
  // may be a new column's default. Each type is created once.
  const emittedEnums = new Set<string>();
  const createEnum = (enumName: string): void => {
    const values = enums?.[enumName];
    const snakeName = camelToSnake(enumName);
    if (!values || values.length === 0 || emittedEnums.has(snakeName)) return;
    emittedEnums.add(snakeName);
    add(createEnumTypeSql(enumName, values), { kind: 'enum', name: snakeName });
  };
  if (dialect.name === 'postgres') {
    // Added values first: the runner sends this leading run of `ADD VALUE` statements on
    // its own (see `splitLeadingEnumValues`), so they are committed before a statement in the
    // same migration uses them (Postgres rejects an unsafe use of a new value).
    for (const change of changes) {
      if (change.type === 'enum_altered' && change.enumName && change.addedValues) {
        const enumSnakeName = camelToSnake(change.enumName);
        for (const val of change.addedValues) {
          add(`ALTER TYPE "${enumSnakeName}" ADD VALUE IF NOT EXISTS '${escapeSqlString(val)}';`, {
            kind: 'enumValue',
            name: enumSnakeName,
            value: val,
          });
        }
      }
    }
    for (const change of changes) {
      if (change.type === 'enum_added' && change.enumName) createEnum(change.enumName);
    }
  }

  for (const change of changes) {
    switch (change.type) {
      case 'enum_added':
      case 'enum_altered':
        // Emitted above (Postgres); SQLite enums are CHECK constraints on the columns.
        break;

      case 'table_added': {
        if (!change.table) break;
        const table = tables?.[change.table];
        if (!table) break;
        const tableName = camelToSnake(change.table);
        const cols: string[] = [];
        const primaryKeys: string[] = [];

        // Postgres enum types this table uses that no enum_added change created
        if (dialect.name === 'postgres' && enums) {
          for (const col of Object.values(table.columns)) {
            if (isEnumType(col, enums)) createEnum(enumNameOf(col, enums));
          }
        }

        for (const [colName, col] of Object.entries(table.columns)) {
          cols.push(`  ${columnDef(colName, col, dialect, enums)}`);
          if (col.primary) {
            primaryKeys.push(`"${camelToSnake(colName)}"`);
          }
        }

        if (primaryKeys.length > 0) {
          cols.push(`  PRIMARY KEY (${primaryKeys.join(', ')})`);
        }

        for (const fk of table.foreignKeys) {
          const fkCol = camelToSnake(fk.column);
          const fkTarget = camelToSnake(fk.targetTable);
          const fkTargetCol = camelToSnake(fk.targetColumn);
          cols.push(`  FOREIGN KEY ("${fkCol}") REFERENCES "${fkTarget}" ("${fkTargetCol}")`);
        }

        add(`CREATE TABLE "${tableName}" (\n${cols.join(',\n')}\n);`, {
          kind: 'table',
          table: tableName,
        });

        for (const idx of table.indexes) {
          const idxColsStr = idx.opclass
            ? idx.columns.map((c) => `"${camelToSnake(c)}" ${idx.opclass}`).join(', ')
            : idx.columns.map((c) => `"${camelToSnake(c)}"`).join(', ');
          const idxName =
            idx.name ?? `idx_${tableName}_${idx.columns.map((c) => camelToSnake(c)).join('_')}`;
          const unique = idx.unique ? 'UNIQUE ' : '';
          const using = idx.type && dialect.name === 'postgres' ? ` USING ${idx.type}` : '';
          const withParts: string[] = [];
          if (idx.m != null) withParts.push(`m = ${idx.m}`);
          if (idx.efConstruction != null) withParts.push(`ef_construction = ${idx.efConstruction}`);
          if (idx.lists != null) withParts.push(`lists = ${idx.lists}`);
          const withClause = withParts.length > 0 ? ` WITH (${withParts.join(', ')})` : '';
          const where = idx.where ? ` WHERE ${idx.where}` : '';
          add(
            `CREATE ${unique}INDEX "${idxName}" ON "${tableName}"${using} (${idxColsStr})${withClause}${where};`,
            {
              kind: 'index',
              table: tableName,
              name: idxName,
              columns: idx.columns.map((c) => camelToSnake(c)),
              unique: idx.unique === true,
            },
          );
        }
        break;
      }

      case 'table_removed': {
        if (!change.table) break;
        add(`DROP TABLE "${camelToSnake(change.table)}";`);
        break;
      }

      case 'column_added': {
        if (!change.table || !change.column) break;
        const col = tables?.[change.table]?.columns[change.column];
        if (!col) break;
        if (dialect.name === 'postgres' && enums && isEnumType(col, enums)) {
          createEnum(enumNameOf(col, enums));
        }
        const fk = tables?.[change.table]?.foreignKeys.find((f) => f.column === change.column);
        const references = fk
          ? ` REFERENCES "${camelToSnake(fk.targetTable)}" ("${camelToSnake(fk.targetColumn)}")`
          : '';
        add(
          `ALTER TABLE "${camelToSnake(change.table)}" ADD COLUMN ${columnDef(change.column, col, dialect, enums)}${references};`,
          {
            kind: 'column',
            table: camelToSnake(change.table),
            column: camelToSnake(change.column),
          },
        );
        break;
      }

      case 'column_removed': {
        if (!change.table || !change.column) break;
        add(
          `ALTER TABLE "${camelToSnake(change.table)}" DROP COLUMN "${camelToSnake(change.column)}";`,
        );
        break;
      }

      case 'column_altered': {
        if (!change.table || !change.column) break;
        const snakeTable = camelToSnake(change.table);
        const snakeCol = camelToSnake(change.column);

        if (change.newType !== undefined) {
          add(`ALTER TABLE "${snakeTable}" ALTER COLUMN "${snakeCol}" TYPE ${change.newType};`);
        }

        if (change.newNullable !== undefined) {
          if (change.newNullable) {
            add(`ALTER TABLE "${snakeTable}" ALTER COLUMN "${snakeCol}" DROP NOT NULL;`);
          } else {
            add(`ALTER TABLE "${snakeTable}" ALTER COLUMN "${snakeCol}" SET NOT NULL;`);
          }
        }

        if (change.newDefault !== undefined) {
          if (change.newDefault) {
            add(
              `ALTER TABLE "${snakeTable}" ALTER COLUMN "${snakeCol}" SET DEFAULT ${change.newDefault};`,
            );
          } else {
            add(`ALTER TABLE "${snakeTable}" ALTER COLUMN "${snakeCol}" DROP DEFAULT;`);
          }
        }
        break;
      }

      case 'column_renamed': {
        if (!change.table || !change.oldColumn || !change.newColumn) break;
        const table = camelToSnake(change.table);
        const from = camelToSnake(change.oldColumn);
        const to = camelToSnake(change.newColumn);
        add(`ALTER TABLE "${table}" RENAME COLUMN "${from}" TO "${to}";`, {
          renames: { table, from, to },
        });
        break;
      }

      case 'index_added': {
        if (!change.table || !change.columns) break;
        const snakeTable = camelToSnake(change.table);
        const idxColsStr = change.indexOpclass
          ? change.columns.map((c) => `"${camelToSnake(c)}" ${change.indexOpclass}`).join(', ')
          : change.columns.map((c) => `"${camelToSnake(c)}"`).join(', ');
        const idxName =
          change.indexName ??
          `idx_${snakeTable}_${change.columns.map((c) => camelToSnake(c)).join('_')}`;
        const unique = change.indexUnique ? 'UNIQUE ' : '';
        // USING clause only supported on Postgres
        const using =
          change.indexType && dialect.name === 'postgres' ? ` USING ${change.indexType}` : '';
        const withParts: string[] = [];
        if (change.indexM != null) withParts.push(`m = ${change.indexM}`);
        if (change.indexEfConstruction != null)
          withParts.push(`ef_construction = ${change.indexEfConstruction}`);
        if (change.indexLists != null) withParts.push(`lists = ${change.indexLists}`);
        const withClause = withParts.length > 0 ? ` WITH (${withParts.join(', ')})` : '';
        const where = change.indexWhere ? ` WHERE ${change.indexWhere}` : '';
        add(
          `CREATE ${unique}INDEX "${idxName}" ON "${snakeTable}"${using} (${idxColsStr})${withClause}${where};`,
          {
            kind: 'index',
            table: snakeTable,
            name: idxName,
            columns: change.columns.map((c) => camelToSnake(c)),
            unique: change.indexUnique === true,
          },
        );
        break;
      }

      case 'index_removed': {
        if (!change.table || !change.columns) break;
        const snakeTable = camelToSnake(change.table);
        const idxName =
          change.indexName ??
          `idx_${snakeTable}_${change.columns.map((c) => camelToSnake(c)).join('_')}`;
        add(`DROP INDEX "${idxName}";`);
        break;
      }

      case 'enum_removed': {
        if (!change.enumName) break;
        // Postgres: DROP TYPE; SQLite: nothing (type is not created)
        if (dialect.name === 'postgres') {
          add(`DROP TYPE "${camelToSnake(change.enumName)}";`);
        }
        break;
      }
    }
  }

  return statements;
}

/**
 * Generate rollback SQL from a set of diff changes.
 * Reverses the operation of each change.
 */
export function generateRollbackSql(
  changes: DiffChange[],
  ctx?: SqlGeneratorContext,
  dialect: Dialect = defaultPostgresDialect,
): string {
  const reverseChanges: DiffChange[] = changes
    .slice()
    .reverse()
    .map((change) => {
      switch (change.type) {
        case 'table_added':
          return { ...change, type: 'table_removed' as const };
        case 'table_removed':
          return { ...change, type: 'table_added' as const };
        case 'column_added':
          return { ...change, type: 'column_removed' as const };
        case 'column_removed':
          return { ...change, type: 'column_added' as const };
        case 'column_altered':
          return {
            ...change,
            oldType: change.newType,
            newType: change.oldType,
            oldNullable: change.newNullable,
            newNullable: change.oldNullable,
            oldDefault: change.newDefault,
            newDefault: change.oldDefault,
          };
        case 'column_renamed':
          return {
            ...change,
            oldColumn: change.newColumn,
            newColumn: change.oldColumn,
          };
        case 'index_added':
          return { ...change, type: 'index_removed' as const };
        case 'index_removed':
          return { ...change, type: 'index_added' as const };
        case 'enum_added':
          return { ...change, type: 'enum_removed' as const };
        case 'enum_removed':
          return { ...change, type: 'enum_added' as const };
        case 'enum_altered':
          return {
            ...change,
            addedValues: change.removedValues,
            removedValues: change.addedValues,
          };
        default:
          return change;
      }
    });

  return generateMigrationSql(reverseChanges, ctx, dialect);
}
