// ---------------------------------------------------------------------------
// @vertz/db/internals -- Internal utilities for cross-package use only
//
// These are NOT part of the public API and may change without notice.
// Other @vertz packages may import from here; application code should not.
// ---------------------------------------------------------------------------

// Local SQLite driver (better-sqlite3; used by @vertz/cli db commands)
export {
  createLocalSqliteDriver,
  type LocalSqliteDriver,
  type SqliteDriver,
  sqliteMigrationQueryFn,
} from './client/sqlite-driver';
// Auto-migrate (used by @vertz/cli dev server pipeline)
export { type AutoMigrateOptions, autoMigrate } from './migration/auto-migrate';
// Live-database baseline (used by the @vertz/cli dev schema sync)
export { computeDiff } from './migration/differ';
export { reconcileWithDatabase } from './migration/live-baseline';
export { SQLITE_LIMITS_DOCS } from './cli/migrate-dev';
export { type SqliteAddColumnLimit, sqliteAddColumnLimit } from './migration/sql-generator';
// Snapshot storage (Node.js — uses node:fs, node:path)
export { NodeSnapshotStorage } from './migration/snapshot-storage';
// Aggregate
export type { AggregateArgs, CountArgs, GroupByArgs } from './query/aggregate';
// Query executor
export type { ExecutorResult, QueryFn } from './query/executor';
export { executeQuery } from './query/executor';
// Query helpers
export {
  getColumnNames,
  getColumnsWithoutAnnotations,
  getDefaultColumns,
  getPrimaryKeyColumns,
  getTimestampColumns,
  resolveSelectColumns,
} from './query/helpers';
// Row mapping (snake_case -> camelCase)
export { mapRow, mapRows } from './query/row-mapper';
