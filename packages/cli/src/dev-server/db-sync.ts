/**
 * The database schema sync `vertz dev` runs before it (re)starts the server (Node mode).
 *
 * It diffs the schema against the live database, not against a saved snapshot: tables and
 * columns the database lacks are created with the same SQL generator `vertz db push` uses
 * (`push()` from `@vertz/db`). Nothing is ever dropped or altered. A column the schema no
 * longer declares (removed or renamed) stays with its data and is reported once.
 *
 * Diffing against the database makes the sync safe to run on every restart: it works on a
 * database `createDb({ migrations: { autoApply: true } })` created, and it never writes
 * `migrations/_snapshot.json`, so `vertz db migrate` still sees every change it has to put
 * in a migration file. The sync runs before the server starts, so the app's own `autoApply`
 * then finds every table in place.
 */

import { introspectPostgres, introspectSqlite, push, type SchemaSnapshot } from '@vertz/db';
import { reconcileWithDatabase, sqliteAddColumnNeedsRebuild } from '@vertz/db/internals';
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

/**
 * A new column the sync does not add: SQLite can only add it by rebuilding the table, and
 * the rebuilt table would lose the columns the schema no longer declares.
 */
export interface BlockedColumn {
  table: string;
  column: string;
  /** The table's columns that are no longer in the schema (database names). */
  leftovers: string[];
}

export interface SchemaSyncPlan {
  /**
   * The current schema reduced to the tables and columns the database already has. Diffing
   * it against the current schema yields only additions.
   */
  baseline: SchemaSnapshot;
  /** The schema to sync to: the current schema without the blocked columns. */
  target: SchemaSnapshot;
  /** `table <name>` for each new table, `<table>.<column>` for each new column. */
  additions: string[];
  leftovers: LeftoverColumn[];
  blocked: BlockedColumn[];
}

export interface SchemaSyncResult {
  additions: string[];
  leftovers: LeftoverColumn[];
  blocked: BlockedColumn[];
  /** The SQL that ran (empty when the database was already in sync). */
  sql: string;
}

const EMPTY: SchemaSnapshot = { version: 1, tables: {}, enums: {} };

/**
 * Compare the declared schema with the live database. Tables and columns are matched by
 * their database (snake_case) names. Tables the schema doesn't declare are ignored: they may
 * belong to the framework or to another app.
 */
export function planSchemaSync(
  current: SchemaSnapshot,
  live: SchemaSnapshot,
  dialectName: DbSyncContext['dialectName'],
): SchemaSyncPlan {
  const additions: string[] = [];
  const leftovers: LeftoverColumn[] = [];
  const blocked: BlockedColumn[] = [];
  const targetTables = { ...current.tables };

  for (const [name, declared] of Object.entries(current.tables)) {
    const liveTable = live.tables[camelToSnake(name)];
    if (!liveTable) {
      additions.push(`table ${name}`);
      continue;
    }
    const liveColumns = new Set(Object.keys(liveTable.columns));
    const declaredColumns = new Set(Object.keys(declared.columns).map((c) => camelToSnake(c)));
    const tableLeftovers: string[] = [];
    for (const [column, snapshot] of Object.entries(liveTable.columns)) {
      if (declaredColumns.has(column)) continue;
      tableLeftovers.push(column);
      leftovers.push({
        table: name,
        column,
        blocksInserts: !snapshot.nullable && snapshot.default === undefined,
      });
    }

    const targetColumns = { ...declared.columns };
    for (const [column, snapshot] of Object.entries(declared.columns)) {
      if (liveColumns.has(camelToSnake(column))) continue;
      if (
        dialectName === 'sqlite' &&
        tableLeftovers.length > 0 &&
        sqliteAddColumnNeedsRebuild(column, snapshot, declared)
      ) {
        blocked.push({ table: name, column, leftovers: tableLeftovers });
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

  return { baseline: { ...baseline, rls: current.rls }, target, additions, leftovers, blocked };
}

/** Create the tables and columns the database lacks. */
export async function syncSchema(context: DbSyncContext): Promise<SchemaSyncResult> {
  const introspect = context.dialectName === 'sqlite' ? introspectSqlite : introspectPostgres;
  const live = await introspect(context.queryFn);
  const plan = planSchemaSync(context.currentSnapshot, live, context.dialectName);
  const { sql } = await push({
    queryFn: context.queryFn,
    currentSnapshot: plan.target,
    previousSnapshot: plan.baseline,
    dialect: context.dialect,
  });
  return { additions: plan.additions, leftovers: plan.leftovers, blocked: plan.blocked, sql };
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

function describeBlocked(blocked: BlockedColumn): string {
  const leftovers = blocked.leftovers.map((c) => `${blocked.table}.${c}`).join(', ');
  const them = blocked.leftovers.length === 1 ? 'it' : 'them';
  return (
    `Database: ${blocked.table}.${blocked.column} was not added. SQLite can only add it by ` +
    `rebuilding ${blocked.table}, and the rebuild would drop ${leftovers}, which the schema ` +
    'no longer declares. ' +
    `Drop ${them} with \`vertz db migrate\` or declare ${them} again, then save.`
  );
}

/** The failure message with a hint for the errors a new column commonly hits. */
function describeFailure(error: unknown): string {
  // A SQLite table rebuild reports the temporary table's name.
  const message = errorMessage(error).replace(/__vertz_rebuild_/g, '');
  // SQLite: "Cannot add a NOT NULL column with default value NULL" or "NOT NULL constraint
  // failed" (rebuild). Postgres: 'column "x" of relation "t" contains null values'.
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
      for (const blocked of result.blocked) {
        const key = `blocked ${blocked.table}.${blocked.column}`;
        if (reported.has(key)) continue;
        reported.add(key);
        log.error(describeBlocked(blocked));
      }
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
