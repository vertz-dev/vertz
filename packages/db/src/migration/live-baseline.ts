import { camelToSnake } from '../sql/casing';
import type { IndexSnapshot, SchemaSnapshot, TableSnapshot } from './snapshot';

/** The name the SQL generator gives an index (explicit name, or `idx_<table>_<columns>`). */
export function indexName(tableName: string, index: IndexSnapshot): string {
  return (
    index.name ??
    `idx_${camelToSnake(tableName)}_${index.columns.map((c) => camelToSnake(c)).join('_')}`
  );
}

function liveIndexNames(table: TableSnapshot | undefined): Set<string> {
  return new Set((table?.indexes ?? []).flatMap((index) => (index.name ? [index.name] : [])));
}

/**
 * `declared` reduced to what the live table already has: its columns that exist in the
 * database, the indexes the database has by name, and the foreign keys of those columns.
 */
export function reduceToLiveTable(
  tableName: string,
  declared: TableSnapshot,
  live: TableSnapshot,
): TableSnapshot {
  const liveIndexes = liveIndexNames(live);
  const columns = Object.fromEntries(
    Object.entries(declared.columns).filter(([name]) => camelToSnake(name) in live.columns),
  );
  return {
    ...declared,
    columns,
    indexes: declared.indexes.filter((index) => liveIndexes.has(indexName(tableName, index))),
    foreignKeys: declared.foreignKeys.filter((fk) => fk.column in columns),
  };
}

function reconcileTable(
  tableName: string,
  previous: TableSnapshot,
  declared: TableSnapshot,
  live: TableSnapshot,
): TableSnapshot {
  const columns = { ...previous.columns };
  for (const [name, column] of Object.entries(declared.columns)) {
    // Already in the database although the previous migration didn't have it.
    if (!(name in columns) && camelToSnake(name) in live.columns) columns[name] = column;
  }
  for (const name of Object.keys(previous.columns)) {
    // Removed from the schema and already gone from the database.
    if (!(name in declared.columns) && !(camelToSnake(name) in live.columns)) delete columns[name];
  }

  const liveIndexes = liveIndexNames(live);
  const previousNames = new Set(previous.indexes.map((index) => indexName(tableName, index)));
  const declaredNames = new Set(declared.indexes.map((index) => indexName(tableName, index)));
  const indexes = [
    ...previous.indexes.filter(
      (index) =>
        declaredNames.has(indexName(tableName, index)) ||
        liveIndexes.has(indexName(tableName, index)),
    ),
    ...declared.indexes.filter(
      (index) =>
        !previousNames.has(indexName(tableName, index)) &&
        liveIndexes.has(indexName(tableName, index)),
    ),
  ];

  return { ...previous, columns, indexes };
}

/**
 * The previous snapshot, adjusted to what the database already has.
 *
 * `vertz dev` and `vertz db push` add tables, columns, indexes and enum values straight to
 * the development database without a migration file. When `vertz db migrate` later writes
 * the migration for those changes, diffing this baseline (instead of `previous`) against
 * `current` yields only what the database still lacks, so the new file can be recorded
 * without running statements that would fail (`column already exists`). Things the schema
 * dropped that the database no longer has are left out as well.
 *
 * The live snapshot comes from `introspectPostgres` / `introspectSqlite` and is keyed by
 * database (snake_case) names.
 */
export function reconcileWithDatabase(
  previous: SchemaSnapshot,
  current: SchemaSnapshot,
  live: SchemaSnapshot,
  dialectName: 'postgres' | 'sqlite',
): SchemaSnapshot {
  const tables: Record<string, TableSnapshot> = { ...previous.tables };

  for (const [name, declared] of Object.entries(current.tables)) {
    const liveTable = live.tables[camelToSnake(name)];
    if (!liveTable) continue;
    const previousTable = previous.tables[name];
    tables[name] = previousTable
      ? reconcileTable(name, previousTable, declared, liveTable)
      : reduceToLiveTable(name, declared, liveTable);
  }
  for (const name of Object.keys(previous.tables)) {
    if (!(name in current.tables) && !live.tables[camelToSnake(name)]) delete tables[name];
  }

  // SQLite has no enum types (enums are CHECK constraints on their columns).
  const enums: Record<string, string[]> = { ...previous.enums };
  if (dialectName === 'postgres') {
    for (const [name, values] of Object.entries(current.enums)) {
      const liveValues = live.enums[camelToSnake(name)];
      if (!liveValues) continue;
      const known = new Set([...(previous.enums[name] ?? []), ...liveValues]);
      enums[name] = values.filter((value) => known.has(value));
    }
    for (const name of Object.keys(previous.enums)) {
      if (!(name in current.enums) && !live.enums[camelToSnake(name)]) delete enums[name];
    }
  }

  return { ...previous, tables, enums };
}
