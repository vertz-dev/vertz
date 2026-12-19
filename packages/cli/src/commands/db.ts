import type {
  BaselineResult,
  CodegenOptions,
  Dialect,
  GeneratedFile,
  MigrateDeployResult,
  MigrateDevResult,
  MigrateStatusResult,
  MigrationFile,
  MigrationQueryFn,
  PushResult,
  ResetResult,
  SchemaSnapshot,
} from '@vertz/db';
import {
  baseline,
  generateSchemaCode,
  introspectPostgres,
  introspectSqlite,
  migrateDeploy,
  migrateDev,
  migrateStatus,
  reset,
} from '@vertz/db';
import { err, ok, type Result } from '@vertz/errors';
import { type LeftoverColumn, type SkippedColumn, syncSchema } from '../dev-server/db-sync';
import type { IntrospectContext } from './load-db-context';

/**
 * A command's error, keeping the database's own message (the `cause`), e.g.
 * `Failed to apply migration: 0002_x.sql: no such table: nope`.
 */
function withCause(error: { message: string; cause?: unknown }): Error {
  const { cause } = error;
  if (!(cause instanceof Error) || error.message.includes(cause.message)) {
    return new Error(error.message, cause === undefined ? undefined : { cause });
  }
  return new Error(`${error.message}: ${cause.message}`, { cause });
}

// ---------------------------------------------------------------------------
// Shared context — assembled by loadDbContext() in cli.ts
// ---------------------------------------------------------------------------

export interface DbCommandContext {
  queryFn: MigrationQueryFn;
  /** Snapshot derived from the current schema file exports. */
  currentSnapshot: SchemaSnapshot;
  /** Previous snapshot — loaded from disk, or empty if no saved snapshot exists. */
  previousSnapshot: SchemaSnapshot;
  /** Raw saved snapshot from disk (undefined when no _snapshot.json exists yet). */
  savedSnapshot?: SchemaSnapshot;
  migrationFiles: MigrationFile[];
  migrationsDir: string;
  existingFiles: string[];
  dialect: Dialect;
  writeFile: (path: string, content: string) => Promise<void>;
  readFile: (path: string) => Promise<string>;
  /** Close the database connection. Must be called when done. */
  close: () => Promise<void>;
}

// ---------------------------------------------------------------------------
// vertz db push
// ---------------------------------------------------------------------------

export interface DbPushOptions {
  ctx: DbCommandContext;
}

export interface DbPushResult extends PushResult {
  /** Columns the database has but the schema no longer declares (push never drops them). */
  leftovers: LeftoverColumn[];
  /** New columns push did not add (SQLite cannot add them in place). */
  skipped: SkippedColumn[];
}

/**
 * Diff the schema against the live database, not against `migrations/_snapshot.json`: push
 * writes no snapshot, and the app (`autoApply`) or `vertz dev` may have created tables the
 * snapshot doesn't know. Like the `vertz dev` sync, it only adds tables and columns (and skips
 * columns SQLite cannot add in place); drops, renames and type changes go through
 * `vertz db migrate`.
 */
export async function dbPushAction(options: DbPushOptions): Promise<Result<DbPushResult, Error>> {
  const { ctx } = options;
  try {
    const { sql, additions, leftovers, skipped } = await syncSchema({
      dialectName: ctx.dialect.name,
      dialect: ctx.dialect,
      currentSnapshot: ctx.currentSnapshot,
      previousSnapshot: ctx.savedSnapshot,
      queryFn: ctx.queryFn,
      close: ctx.close,
    });
    // `table <name>` or `<table>.<column>`.
    const tablesAffected = [
      ...new Set(additions.map((a) => (a.startsWith('table ') ? a.slice(6) : a.split('.')[0]))),
    ].filter((t): t is string => t !== undefined);
    return ok({ sql, tablesAffected, leftovers, skipped });
  } catch (error) {
    return err(new Error(error instanceof Error ? error.message : String(error)));
  }
}

// ---------------------------------------------------------------------------
// vertz db migrate
// ---------------------------------------------------------------------------

export interface DbMigrateOptions {
  ctx: DbCommandContext;
  name?: string;
  dryRun: boolean;
}

export async function dbMigrateAction(
  options: DbMigrateOptions,
): Promise<Result<MigrateDevResult, Error>> {
  try {
    const data = await migrateDev({
      queryFn: options.ctx.queryFn,
      currentSnapshot: options.ctx.currentSnapshot,
      previousSnapshot: options.ctx.previousSnapshot,
      migrationName: options.name,
      existingFiles: options.ctx.existingFiles,
      migrationsDir: options.ctx.migrationsDir,
      writeFile: options.ctx.writeFile,
      readFile: options.ctx.readFile,
      dryRun: options.dryRun,
      dialect: options.ctx.dialect,
    });
    return ok(data);
  } catch (error) {
    return err(new Error(error instanceof Error ? error.message : String(error)));
  }
}

// ---------------------------------------------------------------------------
// vertz db deploy
// ---------------------------------------------------------------------------

export interface DbDeployOptions {
  ctx: DbCommandContext;
  dryRun: boolean;
}

export async function dbDeployAction(
  options: DbDeployOptions,
): Promise<Result<MigrateDeployResult, Error>> {
  const result = await migrateDeploy({
    queryFn: options.ctx.queryFn,
    migrationFiles: options.ctx.migrationFiles,
    dryRun: options.dryRun,
    dialect: options.ctx.dialect,
  });
  if (!result.ok) {
    return err(withCause(result.error));
  }
  return ok(result.data);
}

// ---------------------------------------------------------------------------
// vertz db status
// ---------------------------------------------------------------------------

export interface DbStatusOptions {
  ctx: DbCommandContext;
}

export async function dbStatusAction(
  options: DbStatusOptions,
): Promise<Result<MigrateStatusResult, Error>> {
  const result = await migrateStatus({
    queryFn: options.ctx.queryFn,
    migrationFiles: options.ctx.migrationFiles,
    currentSnapshot: options.ctx.currentSnapshot,
    savedSnapshot: options.ctx.savedSnapshot,
    dialect: options.ctx.dialect,
  });
  if (!result.ok) {
    return err(withCause(result.error));
  }
  return ok(result.data);
}

// ---------------------------------------------------------------------------
// vertz db reset
// ---------------------------------------------------------------------------

export interface DbResetOptions {
  ctx: DbCommandContext;
}

export async function dbResetAction(options: DbResetOptions): Promise<Result<ResetResult, Error>> {
  const result = await reset({
    queryFn: options.ctx.queryFn,
    migrationFiles: options.ctx.migrationFiles,
    dialect: options.ctx.dialect,
  });
  if (!result.ok) {
    return err(withCause(result.error));
  }
  return ok(result.data);
}

// ---------------------------------------------------------------------------
// vertz db baseline
// ---------------------------------------------------------------------------

export interface DbBaselineOptions {
  ctx: DbCommandContext;
}

export async function dbBaselineAction(
  options: DbBaselineOptions,
): Promise<Result<BaselineResult, Error>> {
  const result = await baseline({
    queryFn: options.ctx.queryFn,
    migrationFiles: options.ctx.migrationFiles,
    dialect: options.ctx.dialect,
  });
  if (!result.ok) {
    return err(withCause(result.error));
  }
  return ok(result.data);
}

// ---------------------------------------------------------------------------
// vertz db pull
// ---------------------------------------------------------------------------

export interface DbPullOptions {
  ctx: IntrospectContext;
  dryRun: boolean;
  mode: CodegenOptions['mode'];
}

export interface DbPullResult {
  files: GeneratedFile[];
  dryRun: boolean;
}

export async function dbPullAction(options: DbPullOptions): Promise<Result<DbPullResult, Error>> {
  try {
    const introspect = options.ctx.dialectName === 'sqlite' ? introspectSqlite : introspectPostgres;
    const snapshot = await introspect(options.ctx.queryFn);

    const files = generateSchemaCode(snapshot, {
      dialect: options.ctx.dialectName,
      mode: options.mode,
    });

    return ok({ files, dryRun: options.dryRun });
  } catch (error) {
    return err(new Error(error instanceof Error ? error.message : String(error)));
  }
}
