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
import { camelToSnake } from '@vertz/db/sql';
import type { DbSyncContext } from '../commands/load-db-context';
import type { DevLogger } from './dev-loop';

type TableSnapshot = SchemaSnapshot['tables'][string];

/** A column the database has but the schema no longer declares. */
export interface LeftoverColumn {
  table: string;
  /** The column name in the database. */
  column: string;
  /** NOT NULL without a default: inserts that don't set it fail. */
  blocksInserts: boolean;
}

export interface SchemaSyncPlan {
  /**
   * The current schema reduced to the tables and columns the database already has. Diffing
   * it against the current schema yields only additions.
   */
  baseline: SchemaSnapshot;
  /** `table <name>` for each new table, `<table>.<column>` for each new column. */
  additions: string[];
  leftovers: LeftoverColumn[];
}

export interface SchemaSyncResult {
  additions: string[];
  leftovers: LeftoverColumn[];
  /** The SQL that ran (empty when the database was already in sync). */
  sql: string;
}

function baselineTable(declared: TableSnapshot, liveColumns: Set<string>): TableSnapshot {
  const columns = Object.fromEntries(
    Object.entries(declared.columns).filter(([name]) => liveColumns.has(camelToSnake(name))),
  );
  return {
    ...declared,
    columns,
    indexes: declared.indexes.filter((index) => index.columns.every((name) => name in columns)),
    foreignKeys: declared.foreignKeys.filter((fk) => fk.column in columns),
  };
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
): SchemaSyncPlan {
  const tables: Record<string, TableSnapshot> = {};
  const additions: string[] = [];
  const leftovers: LeftoverColumn[] = [];

  for (const [name, declared] of Object.entries(current.tables)) {
    const liveTable = live.tables[camelToSnake(name)];
    if (!liveTable) {
      additions.push(`table ${name}`);
      continue;
    }
    const liveColumns = new Set(Object.keys(liveTable.columns));
    tables[name] = baselineTable(declared, liveColumns);
    for (const column of Object.keys(declared.columns)) {
      if (!liveColumns.has(camelToSnake(column))) additions.push(`${name}.${column}`);
    }

    const declaredColumns = new Set(Object.keys(declared.columns).map((c) => camelToSnake(c)));
    for (const [column, snapshot] of Object.entries(liveTable.columns)) {
      if (declaredColumns.has(column)) continue;
      leftovers.push({
        table: name,
        column,
        blocksInserts: !snapshot.nullable && snapshot.default === undefined,
      });
    }
  }

  // SQLite has no enum types (enums are CHECK constraints on the column), so there is
  // nothing to create. Postgres enums the database lacks are left out so they get created.
  const enums =
    dialectName === 'sqlite'
      ? current.enums
      : Object.fromEntries(Object.entries(current.enums).filter(([name]) => name in live.enums));

  return {
    baseline: { version: 1, tables, enums, rls: current.rls },
    additions,
    leftovers,
  };
}

/** Create the tables and columns the database lacks. */
export async function syncSchema(context: DbSyncContext): Promise<SchemaSyncResult> {
  const introspect = context.dialectName === 'sqlite' ? introspectSqlite : introspectPostgres;
  const live = await introspect(context.queryFn);
  const plan = planSchemaSync(context.currentSnapshot, live, context.dialectName);
  const { sql } = await push({
    queryFn: context.queryFn,
    currentSnapshot: context.currentSnapshot,
    previousSnapshot: plan.baseline,
    dialect: context.dialect,
  });
  return { additions: plan.additions, leftovers: plan.leftovers, sql };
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

/**
 * The sync step of the dev loop. It never throws: a missing config, a schema that doesn't
 * load, a failed statement or a database that doesn't answer is printed, and the server
 * starts anyway.
 */
export function createDbSyncer(options: DbSyncerOptions): () => Promise<void> {
  const { load, log, sync = syncSchema, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  let hintShown = false;
  const reported = new Set<string>();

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
    } catch (error) {
      const message = errorMessage(error);
      // SQLite: "Cannot add a NOT NULL column with default value NULL".
      // Postgres: 'column "x" of relation "t" contains null values'.
      const hint = /NOT NULL|contains null values/i.test(message)
        ? '. A new NOT NULL column on an existing table needs a .default(...), or make it .nullable().'
        : '';
      log.error(`Database schema sync failed: ${message}${hint}`);
    } finally {
      try {
        await context.close();
      } catch {
        // A failed close must not hide the sync result.
      }
    }
  }

  return async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    const outcome = await Promise.race([run(), timedOut]);
    clearTimeout(timer);
    if (outcome === 'timeout') {
      log.error(
        `Database schema sync timed out after ${formatDuration(timeoutMs)}; starting the server without it.`,
      );
    }
  };
}
