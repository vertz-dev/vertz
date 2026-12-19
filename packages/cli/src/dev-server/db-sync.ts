/**
 * The database schema sync `vertz dev` runs before it (re)starts the server (Node mode).
 *
 * It diffs the schema against the live database, not against a saved snapshot: tables and
 * columns the database lacks are created with the same SQL generator `vertz db push` uses
 * (`push()` from `@vertz/db`). Nothing is ever dropped, altered or rebuilt. A column the
 * schema no longer declares (removed or renamed) stays with its data and is reported once. A
 * new column SQLite cannot add in place (`ALTER TABLE ... ADD COLUMN` rejects it) is skipped
 * and reported once.
 *
 * Diffing against the database makes the sync safe to run on every restart: it works on a
 * database `createDb({ migrations: { autoApply: true } })` created, and it never writes
 * `migrations/_snapshot.json`, so `vertz db migrate` still sees every change it has to put
 * in a migration file. The sync runs before the server starts, so the app's own `autoApply`
 * then finds every table in place.
 */

import { introspectPostgres, introspectSqlite, push, type SchemaSnapshot } from '@vertz/db';
import {
  computeDiff,
  reconcileWithDatabase,
  SQLITE_LIMITS_DOCS,
  sqliteAddColumnLimit,
} from '@vertz/db/internals';
import { camelToSnake } from '@vertz/db/sql';
import type { DbSyncContext } from '../commands/load-db-context';
import type { DevLogger } from './dev-loop';

/** A column the database has but the schema no longer declares. */
export interface LeftoverColumn {
  table: string;
  /** The column name in the database. */
  column: string;
  /** NOT NULL without a default: inserts that don't set it fail. */
  blocksInserts: boolean;
}

/** A new column the sync does not add. The table and its rows are left as they are. */
export type SkippedColumn =
  | {
      /** SQLite's `ALTER TABLE ... ADD COLUMN` cannot add it. */
      kind: 'sqlite-limit';
      table: string;
      column: string;
      reason: string;
      /** What to declare instead. */
      hint: string;
    }
  | {
      /**
       * `vertz db migrate` will rename `from` to this column (the diff against
       * `migrations/_snapshot.json` says so). Adding it now would leave the data in `from`
       * and block that rename.
       */
      kind: 'rename';
      table: string;
      column: string;
      /** The column (schema name) the migration renames. */
      from: string;
    };

export interface SchemaSyncPlan {
  /**
   * The current schema reduced to the tables and columns the database already has. Diffing
   * it against the current schema yields only additions.
   */
  baseline: SchemaSnapshot;
  /** The schema to sync to: the current schema without the skipped columns. */
  target: SchemaSnapshot;
  /** `table <name>` for each new table, `<table>.<column>` for each new column. */
  additions: string[];
  leftovers: LeftoverColumn[];
  skipped: SkippedColumn[];
}

export interface SchemaSyncResult {
  additions: string[];
  leftovers: LeftoverColumn[];
  skipped: SkippedColumn[];
  /** The SQL that ran (empty when the database was already in sync). */
  sql: string;
}

const EMPTY: SchemaSnapshot = { version: 1, tables: {}, enums: {} };

export interface PlanSchemaSyncOptions {
  /** SQLite: the existing tables that have rows (a NOT NULL column without a default can't be added to them). */
  tablesWithRows?: ReadonlySet<string>;
  /**
   * The schema of the last migration (`migrations/_snapshot.json`). A new column that
   * `vertz db migrate` would generate as a rename of a column the database still has is not
   * added, so the migration can rename it with its data.
   */
  previous?: SchemaSnapshot;
}

/** `table` → (new column → renamed column) for the renames `vertz db migrate` would write. */
function pendingRenames(
  previous: SchemaSnapshot | undefined,
  current: SchemaSnapshot,
): Map<string, Map<string, string>> {
  const renames = new Map<string, Map<string, string>>();
  if (!previous) return renames;
  for (const change of computeDiff(previous, current).changes) {
    if (change.type !== 'column_renamed' || !change.table) continue;
    if (!change.oldColumn || !change.newColumn) continue;
    const table = renames.get(change.table) ?? new Map<string, string>();
    table.set(change.newColumn, change.oldColumn);
    renames.set(change.table, table);
  }
  return renames;
}

/**
 * Compare the declared schema with the live database. Tables and columns are matched by
 * their database (snake_case) names. Tables the schema doesn't declare are ignored: they may
 * belong to the framework or to another app.
 */
export function planSchemaSync(
  current: SchemaSnapshot,
  live: SchemaSnapshot,
  dialectName: DbSyncContext['dialectName'],
  options: PlanSchemaSyncOptions = {},
): SchemaSyncPlan {
  const additions: string[] = [];
  const leftovers: LeftoverColumn[] = [];
  const skipped: SkippedColumn[] = [];
  const targetTables = { ...current.tables };
  const renames = pendingRenames(options.previous, current);

  for (const [name, declared] of Object.entries(current.tables)) {
    const liveTable = live.tables[camelToSnake(name)];
    if (!liveTable) {
      additions.push(`table ${name}`);
      continue;
    }
    const liveColumns = new Set(Object.keys(liveTable.columns));
    const declaredColumns = new Set(Object.keys(declared.columns).map((c) => camelToSnake(c)));
    // Columns a pending rename takes care of are reported as a rename, not as leftovers.
    const renamedFrom = new Set<string>();
    for (const [column, from] of renames.get(name) ?? []) {
      if (!liveColumns.has(camelToSnake(column))) renamedFrom.add(camelToSnake(from));
    }
    for (const [column, snapshot] of Object.entries(liveTable.columns)) {
      if (declaredColumns.has(column) || renamedFrom.has(column)) continue;
      leftovers.push({
        table: name,
        column,
        blocksInserts: !snapshot.nullable && snapshot.default === undefined,
      });
    }

    const targetColumns = { ...declared.columns };
    for (const [column, snapshot] of Object.entries(declared.columns)) {
      if (liveColumns.has(camelToSnake(column))) continue;
      const from = renames.get(name)?.get(column);
      if (from && liveColumns.has(camelToSnake(from))) {
        skipped.push({ kind: 'rename', table: name, column, from });
        delete targetColumns[column];
        continue;
      }
      const limit =
        dialectName === 'sqlite'
          ? sqliteAddColumnLimit(column, snapshot, declared, {
              tableHasRows: options.tablesWithRows?.has(name) ?? false,
            })
          : undefined;
      if (limit) {
        skipped.push({ kind: 'sqlite-limit', table: name, column, ...limit });
        delete targetColumns[column];
        continue;
      }
      additions.push(`${name}.${column}`);
    }
    if (Object.keys(targetColumns).length !== Object.keys(declared.columns).length) {
      targetTables[name] = {
        ...declared,
        columns: targetColumns,
        indexes: declared.indexes.filter((index) => index.columns.every((c) => c in targetColumns)),
        foreignKeys: declared.foreignKeys.filter((fk) => fk.column in targetColumns),
      };
    }
  }
  const target: SchemaSnapshot = { ...current, tables: targetTables };

  // The declared schema reduced to what the database has: tables, columns, indexes (by
  // name) and, on Postgres, enum types and their values. SQLite has no enum types.
  const baseline = reconcileWithDatabase(EMPTY, target, live, dialectName);
  if (dialectName === 'postgres') {
    for (const [name, values] of Object.entries(current.enums)) {
      const existing = baseline.enums[name];
      if (!existing) continue;
      for (const value of values) {
        if (!existing.includes(value)) additions.push(`enum ${name} value ${value}`);
      }
    }
  }

  return { baseline: { ...baseline, rls: current.rls }, target, additions, leftovers, skipped };
}

/**
 * SQLite: the existing tables that get a new NOT NULL column without a default and already
 * have rows (SQLite rejects adding such a column to them).
 */
async function sqliteTablesWithRows(
  context: DbSyncContext,
  live: SchemaSnapshot,
): Promise<Set<string>> {
  const tables = new Set<string>();
  for (const [name, declared] of Object.entries(context.currentSnapshot.tables)) {
    const liveTable = live.tables[camelToSnake(name)];
    if (!liveTable) continue;
    const needsCheck = Object.entries(declared.columns).some(
      ([column, snapshot]) =>
        !(camelToSnake(column) in liveTable.columns) &&
        !snapshot.nullable &&
        snapshot.default === undefined,
    );
    if (!needsCheck) continue;
    const { rows } = await context.queryFn(
      `SELECT EXISTS (SELECT 1 FROM "${camelToSnake(name)}") AS "has_rows"`,
      [],
    );
    if (Number(rows[0]?.has_rows) === 1) tables.add(name);
  }
  return tables;
}

/** Create the tables and columns the database lacks. */
export async function syncSchema(context: DbSyncContext): Promise<SchemaSyncResult> {
  const introspect = context.dialectName === 'sqlite' ? introspectSqlite : introspectPostgres;
  const live = await introspect(context.queryFn);
  const tablesWithRows =
    context.dialectName === 'sqlite' ? await sqliteTablesWithRows(context, live) : undefined;
  const plan = planSchemaSync(context.currentSnapshot, live, context.dialectName, {
    tablesWithRows,
    previous: context.previousSnapshot,
  });
  const { sql } = await push({
    queryFn: context.queryFn,
    currentSnapshot: plan.target,
    previousSnapshot: plan.baseline,
    dialect: context.dialect,
  });
  return { additions: plan.additions, leftovers: plan.leftovers, skipped: plan.skipped, sql };
}

export interface DbSyncerOptions {
  /** Loads the `db` config and schema; `null` when the project has no `db` config. */
  load(): Promise<DbSyncContext | null>;
  log: DevLogger;
  /** Default: `syncSchema`. */
  sync?: (context: DbSyncContext) => Promise<SchemaSyncResult>;
  /** How long to wait for the database before starting the server anyway. Default: 10s. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;

function formatDuration(ms: number): string {
  return ms >= 1000 ? `${ms / 1000}s` : `${ms}ms`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeLeftover(leftover: LeftoverColumn): string {
  const base = `Database: ${leftover.table}.${leftover.column} is no longer in the schema. vertz dev never drops columns, so it stays with its data.`;
  return leftover.blocksInserts
    ? `${base} It is NOT NULL without a default, so inserts into ${leftover.table} fail until you drop it.`
    : base;
}

/** Why a new column was not added and what to do instead (`tool`: which command skipped it). */
export function describeSkipped(skipped: SkippedColumn, tool = 'vertz dev'): string {
  const column = `${skipped.table}.${skipped.column}`;
  if (skipped.kind === 'rename') {
    const from = `${skipped.table}.${skipped.from}`;
    return (
      `${column} was not added: it replaces ${from}, which \`vertz db migrate\` will rename ` +
      `to ${skipped.column} (keeping its data). ${tool} never renames columns. Run ` +
      '`vertz db migrate` to apply the rename.'
    );
  }
  return (
    `${column} was not added: SQLite cannot add it to an existing table because ` +
    `${skipped.reason}. ${tool} never rebuilds tables, so ${skipped.table} and its rows are ` +
    `untouched. Instead, ${skipped.hint}, or write the migration by hand: ${SQLITE_LIMITS_DOCS}`
  );
}

/** The failure message with a hint for the errors a new column commonly hits. */
function describeFailure(error: unknown): string {
  const message = errorMessage(error);
  // SQLite: "Cannot add a NOT NULL column with default value NULL". Postgres: 'column "x" of
  // relation "t" contains null values'.
  if (/NOT NULL|contains null values/i.test(message)) {
    return `${message}. A new NOT NULL column on an existing table needs a .default(...), or make it .nullable().`;
  }
  // SQLite: "UNIQUE constraint failed". Postgres: "could not create unique index".
  if (/UNIQUE constraint failed|could not create unique index/i.test(message)) {
    return `${message}. A new UNIQUE column needs distinct values in the existing rows: make it .nullable() (existing rows get NULL), or give the rows distinct values first.`;
  }
  return message;
}

/**
 * The sync step of the dev loop. It never throws: a missing config, a schema that doesn't
 * load, a failed statement or a database that doesn't answer is printed, and the server
 * starts anyway.
 */
export function createDbSyncer(options: DbSyncerOptions): () => Promise<void> {
  const { load, log, sync = syncSchema, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  let hintShown = false;
  const reported = new Set<string>();
  // The skipped columns of the previous run: one that stays skipped is reported once; one
  // that comes back after it was resolved is reported again.
  let skippedBefore = new Set<string>();
  // The last failure, with the schema it happened on: the same failure for the same schema
  // is printed once, not on every save.
  let lastFailure: string | undefined;

  async function run(): Promise<void> {
    let context: DbSyncContext | null;
    try {
      context = await load();
    } catch (error) {
      log.error(`Database schema sync skipped: ${errorMessage(error)}`);
      return;
    }
    if (!context) {
      if (!hintShown) {
        hintShown = true;
        log.info(
          'No `db` export in vertz.config.ts, so vertz dev does not sync the database schema.',
        );
      }
      return;
    }

    try {
      const result = await sync(context);
      if (result.additions.length > 0) {
        log.info(`Database schema synced: added ${result.additions.join(', ')}`);
      }
      for (const leftover of result.leftovers) {
        const key = `${leftover.table}.${leftover.column}`;
        if (reported.has(key)) continue;
        reported.add(key);
        log.error(describeLeftover(leftover));
      }
      const skippedNow = new Set<string>();
      for (const skipped of result.skipped) {
        const message = `Database: ${describeSkipped(skipped)}`;
        skippedNow.add(message);
        if (!skippedBefore.has(message)) log.error(message);
      }
      skippedBefore = skippedNow;
      lastFailure = undefined;
    } catch (error) {
      const message = `Database schema sync failed: ${describeFailure(error)}`;
      const failure = `${message}\n${JSON.stringify(context.currentSnapshot)}`;
      if (failure !== lastFailure) log.error(message);
      lastFailure = failure;
    } finally {
      try {
        await context.close();
      } catch {
        // A failed close must not hide the sync result.
      }
    }
  }

  // A sync that timed out keeps running; the next one waits for it (within its own timeout)
  // so two syncs never alter the same database at once.
  let inFlight: Promise<void> | undefined;

  return async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    try {
      if (inFlight && (await Promise.race([inFlight, timedOut])) === 'timeout') {
        log.error(
          `Database schema sync skipped: the previous sync is still running after ${formatDuration(timeoutMs)}; starting the server without it.`,
        );
        return;
      }
      const current = run().finally(() => {
        if (inFlight === current) inFlight = undefined;
      });
      inFlight = current;
      if ((await Promise.race([current, timedOut])) === 'timeout') {
        log.error(
          `Database schema sync timed out after ${formatDuration(timeoutMs)}; starting the server without it.`,
        );
      }
    } finally {
      clearTimeout(timer);
    }
  };
}
