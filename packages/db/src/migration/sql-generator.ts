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
function renderDefaultExpr(expr: string, dialect: Dialect): string {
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
  createAs?: string,
): string {
  const snakeTable = createAs ?? camelToSnake(tableName);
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

/**
 * Whether SQLite's `ALTER TABLE ... ADD COLUMN` rejects the column: it cannot add a PRIMARY
 * KEY or UNIQUE column, a NOT NULL column without a default, a column with a non-constant
 * default (`datetime('now')`, which `.default('now')` and `.autoUpdate()` use; rejected
 * once the table has rows), and it would drop the column's FOREIGN KEY. Such columns are
 * added by rebuilding the table (see `sqliteRebuildSql`).
 */
export function sqliteAddColumnNeedsRebuild(
  columnName: string,
  col: ColumnSnapshot,
  table: TableSnapshot,
): boolean {
  if (col.primary || col.unique) return true;
  if (!col.nullable && col.default === undefined) return true;
  if (
    col.default !== undefined &&
    !SQLITE_CONSTANT_DEFAULT.test(renderDefaultExpr(col.default, defaultSqliteDialect))
  ) {
    return true;
  }
  return table.foreignKeys.some((fk) => fk.column === columnName);
}

const REBUILD_CHECK_TABLE = '__vertz_rebuild_check';

/**
 * The statements that rebuild one SQLite table with its declared definition, the standard
 * way to make a change `ALTER TABLE` cannot (https://sqlite.org/lang_altertable.html#otheralter):
 * create the new table, copy the rows of `copyColumns` (new columns get their defaults),
 * check that every row arrived, drop the old table, rename the new one and recreate the
 * indexes. Foreign keys of other tables follow the rename. Run inside the transaction
 * `sqliteRebuildBlock` opens.
 */
function sqliteRebuildSql(
  tableName: string,
  table: TableSnapshot,
  copyColumns: string[],
  dialect: Dialect,
  enums: Record<string, string[]> | undefined,
): string[] {
  const snakeTable = camelToSnake(tableName);
  const newTable = `__vertz_rebuild_${snakeTable}`;
  const columns = copyColumns.map((c) => `"${camelToSnake(c)}"`).join(', ');
  return [
    buildCreateTableSql(tableName, table, dialect, enums, false, newTable),
    `INSERT INTO "${newTable}" (${columns}) SELECT ${columns} FROM "${snakeTable}";`,
    `INSERT INTO "${REBUILD_CHECK_TABLE}" ("ok") SELECT (SELECT count(*) FROM "${newTable}") = (SELECT count(*) FROM "${snakeTable}");`,
    `DROP TABLE "${snakeTable}";`,
    `ALTER TABLE "${newTable}" RENAME TO "${snakeTable}";`,
    ...table.indexes.map((idx) => buildCreateIndexSql(tableName, idx, dialect, false)),
    `INSERT INTO "${REBUILD_CHECK_TABLE}" ("ok") SELECT NOT EXISTS (SELECT 1 FROM pragma_foreign_key_check('${snakeTable}'));`,
  ];
}

/**
 * Wrap table rebuilds in one transaction with foreign keys off (dropping a referenced table
 * with them on would delete or reject its children's rows; the pragma has no effect inside
 * a transaction, so it is set around it). A failed row-count or foreign-key check fails the
 * `CHECK`, the script stops and the transaction is rolled back, leaving the tables as they
 * were.
 */
function sqliteRebuildBlock(tables: string[], rebuilds: string[]): string {
  return [
    `-- SQLite cannot add these columns with ALTER TABLE: rebuild ${tables.map((t) => `"${t}"`).join(', ')} and copy the rows.`,
    'PRAGMA foreign_keys = OFF;',
    'BEGIN;',
    `CREATE TEMP TABLE "${REBUILD_CHECK_TABLE}" ("ok" INTEGER NOT NULL CONSTRAINT "vertz_rebuild_row_count_or_foreign_key_check" CHECK ("ok" = 1));`,
    ...rebuilds,
    `DROP TABLE "${REBUILD_CHECK_TABLE}";`,
    'COMMIT;',
    'PRAGMA foreign_keys = ON;',
  ].join('\n');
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

/**
 * Generate migration SQL from a set of diff changes.
 */
export function generateMigrationSql(
  changes: DiffChange[],
  ctx?: SqlGeneratorContext,
  dialect: Dialect = defaultPostgresDialect,
): string {
  const statements: string[] = [];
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

  // SQLite: tables that get a column ALTER TABLE cannot add are rebuilt after the other
  // statements. The rebuild creates the table with its full declared definition, so it also
  // covers the table's other added columns, altered columns and index changes.
  const rebuildTables = new Map<string, Set<string>>();
  if (dialect.name === 'sqlite' && tables) {
    for (const change of changes) {
      if (change.type !== 'column_added' || !change.table || !change.column) continue;
      const table = tables[change.table];
      const col = table?.columns[change.column];
      if (table && col && sqliteAddColumnNeedsRebuild(change.column, col, table)) {
        rebuildTables.set(change.table, new Set());
      }
    }
    for (const change of changes) {
      if (change.type === 'column_added' && change.table && change.column) {
        rebuildTables.get(change.table)?.add(change.column);
      }
    }
  }
  const rebuilt = (change: DiffChange): boolean =>
    change.table !== undefined && rebuildTables.has(change.table);

  // Postgres enum types come first: new tables and columns may use them, and a new value
  // may be a new column's default. Each type is created once.
  const emittedEnums = new Set<string>();
  const createEnum = (enumName: string): void => {
    const values = enums?.[enumName];
    const snakeName = camelToSnake(enumName);
    if (!values || values.length === 0 || emittedEnums.has(snakeName)) return;
    emittedEnums.add(snakeName);
    statements.push(createEnumTypeSql(enumName, values));
  };
  if (dialect.name === 'postgres') {
    for (const change of changes) {
      if (change.type === 'enum_added' && change.enumName) createEnum(change.enumName);
      if (change.type === 'enum_altered' && change.enumName && change.addedValues) {
        const enumSnakeName = camelToSnake(change.enumName);
        for (const val of change.addedValues) {
          statements.push(
            `ALTER TYPE "${enumSnakeName}" ADD VALUE IF NOT EXISTS '${escapeSqlString(val)}';`,
          );
        }
      }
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

        statements.push(`CREATE TABLE "${tableName}" (\n${cols.join(',\n')}\n);`);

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
          statements.push(
            `CREATE ${unique}INDEX "${idxName}" ON "${tableName}"${using} (${idxColsStr})${withClause}${where};`,
          );
        }
        break;
      }

      case 'table_removed': {
        if (!change.table) break;
        statements.push(`DROP TABLE "${camelToSnake(change.table)}";`);
        break;
      }

      case 'column_added': {
        if (rebuilt(change)) break;
        if (!change.table || !change.column) break;
        const col = tables?.[change.table]?.columns[change.column];
        if (!col) break;
        if (dialect.name === 'postgres' && enums && isEnumType(col, enums)) {
          createEnum(enumNameOf(col, enums));
        }
        // SQLite adds a column with a foreign key by rebuilding the table (see above).
        const fk = tables?.[change.table]?.foreignKeys.find((f) => f.column === change.column);
        const references = fk
          ? ` REFERENCES "${camelToSnake(fk.targetTable)}" ("${camelToSnake(fk.targetColumn)}")`
          : '';
        statements.push(
          `ALTER TABLE "${camelToSnake(change.table)}" ADD COLUMN ${columnDef(change.column, col, dialect, enums)}${references};`,
        );
        break;
      }

      case 'column_removed': {
        if (!change.table || !change.column) break;
        statements.push(
          `ALTER TABLE "${camelToSnake(change.table)}" DROP COLUMN "${camelToSnake(change.column)}";`,
        );
        break;
      }

      case 'column_altered': {
        if (rebuilt(change)) break;
        if (!change.table || !change.column) break;
        const snakeTable = camelToSnake(change.table);
        const snakeCol = camelToSnake(change.column);

        if (change.newType !== undefined) {
          statements.push(
            `ALTER TABLE "${snakeTable}" ALTER COLUMN "${snakeCol}" TYPE ${change.newType};`,
          );
        }

        if (change.newNullable !== undefined) {
          if (change.newNullable) {
            statements.push(
              `ALTER TABLE "${snakeTable}" ALTER COLUMN "${snakeCol}" DROP NOT NULL;`,
            );
          } else {
            statements.push(`ALTER TABLE "${snakeTable}" ALTER COLUMN "${snakeCol}" SET NOT NULL;`);
          }
        }

        if (change.newDefault !== undefined) {
          if (change.newDefault) {
            statements.push(
              `ALTER TABLE "${snakeTable}" ALTER COLUMN "${snakeCol}" SET DEFAULT ${change.newDefault};`,
            );
          } else {
            statements.push(`ALTER TABLE "${snakeTable}" ALTER COLUMN "${snakeCol}" DROP DEFAULT;`);
          }
        }
        break;
      }

      case 'column_renamed': {
        if (!change.table || !change.oldColumn || !change.newColumn) break;
        statements.push(
          `ALTER TABLE "${camelToSnake(change.table)}" RENAME COLUMN "${camelToSnake(change.oldColumn)}" TO "${camelToSnake(change.newColumn)}";`,
        );
        break;
      }

      case 'index_added': {
        if (rebuilt(change)) break;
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
        statements.push(
          `CREATE ${unique}INDEX "${idxName}" ON "${snakeTable}"${using} (${idxColsStr})${withClause}${where};`,
        );
        break;
      }

      case 'index_removed': {
        if (rebuilt(change)) break;
        if (!change.table || !change.columns) break;
        const snakeTable = camelToSnake(change.table);
        const idxName =
          change.indexName ??
          `idx_${snakeTable}_${change.columns.map((c) => camelToSnake(c)).join('_')}`;
        statements.push(`DROP INDEX "${idxName}";`);
        break;
      }

      case 'enum_removed': {
        if (!change.enumName) break;
        // Postgres: DROP TYPE; SQLite: nothing (type is not created)
        if (dialect.name === 'postgres') {
          statements.push(`DROP TYPE "${camelToSnake(change.enumName)}";`);
        }
        break;
      }
    }
  }

  if (rebuildTables.size > 0 && tables) {
    const rebuilds: string[] = [];
    for (const [tableName, added] of rebuildTables) {
      const table = tables[tableName] as TableSnapshot;
      const copyColumns = Object.keys(table.columns).filter((c) => !added.has(c));
      rebuilds.push(...sqliteRebuildSql(tableName, table, copyColumns, dialect, enums));
    }
    statements.push(
      sqliteRebuildBlock(
        [...rebuildTables.keys()].map((t) => camelToSnake(t)),
        rebuilds,
      ),
    );
  }

  return statements.join('\n\n');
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
