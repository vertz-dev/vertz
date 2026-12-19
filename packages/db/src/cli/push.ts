import type { Dialect } from '../dialect';
import type { MigrationQueryFn, SchemaSnapshot } from '../migration';
import { computeDiff, generateMigrationSql } from '../migration';
import { splitLeadingEnumValues } from '../migration/runner';

export interface PushOptions {
  queryFn: MigrationQueryFn;
  currentSnapshot: SchemaSnapshot;
  previousSnapshot: SchemaSnapshot;
  /** The database's SQL dialect. Default: Postgres. */
  dialect?: Dialect;
}

export interface PushResult {
  sql: string;
  tablesAffected: string[];
}

/**
 * Push schema changes directly to the database without creating a migration file.
 */
export async function push(options: PushOptions): Promise<PushResult> {
  const diff = computeDiff(options.previousSnapshot, options.currentSnapshot);

  const sql = generateMigrationSql(
    diff.changes,
    {
      tables: options.currentSnapshot.tables,
      enums: options.currentSnapshot.enums,
    },
    options.dialect,
  );

  // Apply SQL directly. Postgres: new enum values are committed first, so the rest may
  // use them.
  const { enumValues, rest } =
    options.dialect?.name === 'sqlite'
      ? { enumValues: [], rest: sql }
      : splitLeadingEnumValues(sql);
  for (const statement of enumValues) await options.queryFn(statement, []);
  if (rest.length > 0) {
    await options.queryFn(rest, []);
  }

  // Extract affected table names from changes
  const tablesAffected = [
    ...new Set(diff.changes.map((c) => c.table).filter((t): t is string => t !== undefined)),
  ];

  return { sql, tablesAffected };
}
