import {
  createMigrationQueryError,
  err,
  type MigrationError,
  ok,
  type Result,
} from '@vertz/errors';
import type { Dialect } from '../dialect';
import { defaultPostgresDialect } from '../dialect';
import { DbError } from '../errors/db-error';
import { sha256Hex } from '../util/hash';

/** A SQLite migration left rows that reference a missing parent row; it was rolled back. */
export class MigrationForeignKeyError extends DbError {
  readonly code = 'MIGRATION_FOREIGN_KEY_CHECK_FAILED';
}

/**
 * The query function type expected by the migration runner.
 */
export type MigrationQueryFn = (
  sql: string,
  params: readonly unknown[],
) => Promise<{ rows: readonly Record<string, unknown>[]; rowCount: number }>;

/**
 * Represents a migration that has been applied to the database.
 */
export interface AppliedMigration {
  name: string;
  appliedAt: Date;
  checksum: string;
}

/**
 * Represents a migration file on disk.
 */
export interface MigrationFile {
  name: string;
  sql: string;
  timestamp: number;
}

/**
 * Options for the apply method.
 */
export interface ApplyOptions {
  /** When true, return the SQL statements without executing them. */
  dryRun?: boolean;
  /**
   * SQL to run instead of the migration's own SQL, e.g. only the part the database still
   * lacks (`vertz db migrate` after `vertz dev` added some of it). The history still records
   * the migration's checksum. An empty string runs nothing and only records the migration.
   */
  executeSql?: string;
}

/**
 * Result of applying (or dry-running) a migration.
 */
export interface ApplyResult {
  /** The migration name. */
  name: string;
  /** The SQL that was (or would be) executed. */
  sql: string;
  /** The computed checksum of the migration SQL. */
  checksum: string;
  /** Whether this was a dry run. */
  dryRun: boolean;
  /** The statements that were (or would be) executed, in order. */
  statements: string[];
  /**
   * What the database had wrong before the migration that the migration left as it was, e.g.
   * SQLite rows that already referenced a missing parent row. Absent when there is none.
   */
  warnings?: string[];
}

/**
 * The migration runner interface.
 */
export interface MigrationRunner {
  createHistoryTable(queryFn: MigrationQueryFn): Promise<Result<void, MigrationError>>;
  apply(
    queryFn: MigrationQueryFn,
    sql: string,
    name: string,
    options?: ApplyOptions,
  ): Promise<Result<ApplyResult, MigrationError>>;
  getApplied(queryFn: MigrationQueryFn): Promise<Result<AppliedMigration[], MigrationError>>;
  getPending(files: MigrationFile[], applied: AppliedMigration[]): MigrationFile[];
  detectDrift(files: MigrationFile[], applied: AppliedMigration[]): Promise<string[]>;
  detectOutOfOrder(files: MigrationFile[], applied: AppliedMigration[]): string[];
}

/**
 * Options for creating a migration runner.
 */
export interface MigrationRunnerOptions {
  dialect?: Dialect;
  /**
   * Run each migration and its history record in one transaction (`BEGIN` ... `COMMIT` on
   * the same connection), so a failed statement leaves nothing of the file behind.
   * Default: on for SQLite, where a script otherwise commits statement by statement. A
   * Postgres script already runs as one implicit transaction. Turn it off for a connection
   * that rejects `BEGIN` (Cloudflare D1).
   */
  transaction?: boolean;
}

const HISTORY_TABLE = '_vertz_migrations';

function buildCreateHistorySql(dialect: Dialect): string {
  if (dialect.name === 'sqlite') {
    return `
CREATE TABLE IF NOT EXISTS "${HISTORY_TABLE}" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL UNIQUE,
  "checksum" TEXT NOT NULL,
  "applied_at" TEXT NOT NULL DEFAULT (datetime('now'))
);
`;
  }

  return `
CREATE TABLE IF NOT EXISTS "${HISTORY_TABLE}" (
  "id" serial PRIMARY KEY,
  "name" text NOT NULL UNIQUE,
  "checksum" text NOT NULL,
  "applied_at" timestamp with time zone NOT NULL DEFAULT now()
);
`;
}

/** `ALTER TYPE <name> ADD VALUE [IF NOT EXISTS] '<value>' [BEFORE|AFTER '<value>'];` */
const ENUM_ADD_VALUE =
  /^ALTER\s+TYPE\s+(?:"(?:[^"]|"")+"|[\w.]+)\s+ADD\s+VALUE\s+(?:IF\s+NOT\s+EXISTS\s+)?'(?:[^']|'')*'(?:\s+(?:BEFORE|AFTER)\s+'(?:[^']|'')*')?\s*;/i;
/** Whitespace and `--` comment lines. */
const LEADING_TRIVIA = /^(?:\s+|--[^\n]*(?:\n|$))+/;

/**
 * Postgres: split the `ALTER TYPE ... ADD VALUE` statements at the start of a migration from
 * the rest. A new enum value cannot be used in the transaction that adds it ("unsafe use of
 * new value"), and a multi-statement script runs as one transaction, so these statements
 * are sent (and committed) one by one before the rest. The generator puts them first.
 */
export function splitLeadingEnumValues(sql: string): { enumValues: string[]; rest: string } {
  const enumValues: string[] = [];
  let rest = sql;
  for (;;) {
    const trimmed = rest.replace(LEADING_TRIVIA, '');
    const match = ENUM_ADD_VALUE.exec(trimmed);
    if (!match) break;
    enumValues.push(match[0]);
    rest = trimmed.slice(match[0].length);
  }
  return enumValues.length > 0 ? { enumValues, rest: rest.trim() } : { enumValues, rest: sql };
}

/** String literals, quoted identifiers and comments: never statement keywords or separators. */
const NON_CODE_SQL =
  /'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g;
const TRANSACTION_CONTROL = /^(BEGIN|COMMIT|END|ROLLBACK(?!\s+(?:TRANSACTION\s+)?TO\b))\b/i;
const CREATE_TRIGGER = /^CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i;

/**
 * The first top-level `BEGIN`, `COMMIT`, `END` or `ROLLBACK` statement in a script (not a
 * trigger body's `BEGIN ... END`, not `ROLLBACK TO` a savepoint), e.g. `COMMIT`.
 */
export function findTransactionControl(sql: string): string | undefined {
  let inTrigger = false;
  for (const raw of sql.replace(NON_CODE_SQL, ' ').split(';')) {
    const statement = raw.trim();
    if (inTrigger) {
      // The trigger body's statements end with the `END` of its `BEGIN ... END`.
      if (/^END\b/i.test(statement)) inTrigger = false;
      continue;
    }
    if (CREATE_TRIGGER.test(statement)) {
      inTrigger = true;
      continue;
    }
    const match = TRANSACTION_CONTROL.exec(statement);
    if (match?.[1]) return match[1].toUpperCase();
  }
  return undefined;
}

const DROP_TABLE = /\bDROP\s+TABLE\b/i;
const RENAME_TABLE = /\bALTER\s+TABLE\b[^;]*?\bRENAME\s+TO\b/i;

/**
 * Whether a SQLite script follows the table-rebuild procedure: it drops a table
 * (`DROP TABLE`) or renames one (`ALTER TABLE ... RENAME TO`), ignoring strings and comments.
 */
export function rebuildsTables(sql: string): boolean {
  const code = sql.replace(NON_CODE_SQL, ' ');
  return DROP_TABLE.test(code) || RENAME_TABLE.test(code);
}

/** `BEGIN`, `body`, `COMMIT`; `ROLLBACK` when `body` throws. */
async function inTransactionBlock(
  queryFn: MigrationQueryFn,
  body: () => Promise<void>,
): Promise<void> {
  await queryFn('BEGIN', []);
  try {
    await body();
    await queryFn('COMMIT', []);
  } catch (error) {
    // The driver may have rolled back already (a failed script does).
    await queryFn('ROLLBACK', []).catch(() => {});
    throw error;
  }
}

/**
 * SQLite: apply a migration in one transaction. A file that rebuilds tables (see
 * `rebuildsTables`) runs with foreign keys turned off, as SQLite's table-rebuild procedure
 * needs: they are turned off before the transaction (SQLite ignores `PRAGMA foreign_keys`
 * inside one), so dropping a parent table doesn't delete or null its children. Before the
 * commit, `PRAGMA foreign_key_check` must find no broken reference the database didn't have
 * before the migration (those it had are returned as a warning), and the previous setting is
 * restored afterwards, also when the migration fails. Any other file keeps the connection's
 * setting, so `ON DELETE` / `ON UPDATE` actions run as they do on Postgres.
 */
async function applySqliteTransaction(
  queryFn: MigrationQueryFn,
  sql: string,
  recordSql: string,
  recordParams: readonly unknown[],
  name: string,
): Promise<string[]> {
  let foreignKeysWereOn = false;
  if (rebuildsTables(sql)) {
    const { rows } = await queryFn('PRAGMA foreign_keys', []);
    foreignKeysWereOn = Number(rows[0]?.foreign_keys) === 1;
  }
  if (foreignKeysWereOn) await queryFn('PRAGMA foreign_keys = OFF', []);
  const warnings: string[] = [];
  try {
    await inTransactionBlock(queryFn, async () => {
      // Rows that lacked their parent before the migration are not the migration's doing.
      const before = foreignKeysWereOn ? await foreignKeyViolations(queryFn) : undefined;
      if (sql.trim()) await queryFn(sql, []);
      if (before) {
        const after = await foreignKeyViolations(queryFn);
        assertNoNewViolations(before, after);
        if (before.size > 0) {
          warnings.push(
            `${name}: ${describeViolations(before)} without a matching parent row, already ` +
              'before the migration. `PRAGMA foreign_key_check` lists them.',
          );
        }
      }
      await queryFn(recordSql, recordParams);
    });
  } finally {
    if (foreignKeysWereOn) await queryFn('PRAGMA foreign_keys = ON', []);
  }
  return warnings;
}

/**
 * The rows `PRAGMA foreign_key_check` reports (rows whose parent row is missing), counted
 * by `"child" references "parent"`.
 */
async function foreignKeyViolations(queryFn: MigrationQueryFn): Promise<Map<string, number>> {
  const { rows } = await queryFn('PRAGMA foreign_key_check', []);
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = `"${String(row.table)}" references "${String(row.parent)}"`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function describeViolations(counts: ReadonlyMap<string, number>): string {
  return [...counts].map(([key, count]) => `${count} row(s) in ${key}`).join(', ');
}

/** Throws when the migration left more rows without their parent row than there were. */
function assertNoNewViolations(
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
): void {
  const added = new Map<string, number>();
  for (const [key, count] of after) {
    const extra = count - (before.get(key) ?? 0);
    if (extra > 0) added.set(key, extra);
  }
  if (added.size === 0) return;
  throw new MigrationForeignKeyError(
    `foreign key check failed: ${describeViolations(added)} without a matching parent row. ` +
      'The migration was rolled back. Note: it drops or renames a table, so it runs with ' +
      'foreign keys off: ON DELETE / ON UPDATE actions do not run. Delete or update the ' +
      'child rows in the file.',
  );
}

/**
 * Compute a SHA-256 checksum for migration SQL content.
 */
export async function computeChecksum(sql: string): Promise<string> {
  return sha256Hex(sql);
}

/**
 * Parse a migration filename to extract its timestamp number.
 * Expected format: NNNN_description.sql
 */
export function parseMigrationName(filename: string): { timestamp: number; name: string } | null {
  const match = filename.match(/^(\d+)_(.+)\.sql$/);
  if (!match?.[1] || !match[2]) return null;
  return {
    timestamp: Number.parseInt(match[1], 10),
    name: filename,
  };
}

/**
 * Create a migration runner instance.
 */
export function createMigrationRunner(options?: MigrationRunnerOptions): MigrationRunner {
  const dialect = options?.dialect ?? defaultPostgresDialect;
  const createHistorySql = buildCreateHistorySql(dialect);
  const inTransaction = options?.transaction ?? dialect.name === 'sqlite';

  return {
    async createHistoryTable(queryFn: MigrationQueryFn): Promise<Result<void, MigrationError>> {
      try {
        await queryFn(createHistorySql, []);
        return ok(undefined);
      } catch (cause) {
        return err(
          createMigrationQueryError('Failed to create migration history table', {
            sql: createHistorySql,
            cause,
          }),
        );
      }
    },

    async apply(
      queryFn: MigrationQueryFn,
      sql: string,
      name: string,
      options?: ApplyOptions,
    ): Promise<Result<ApplyResult, MigrationError>> {
      const checksum = await computeChecksum(sql);
      const recordSql = `INSERT INTO "${HISTORY_TABLE}" ("name", "checksum") VALUES (${dialect.param(1)}, ${dialect.param(2)})`;
      const executeSql = options?.executeSql ?? sql;

      const { enumValues, rest } =
        dialect.name === 'postgres'
          ? splitLeadingEnumValues(executeSql)
          : { enumValues: [], rest: executeSql };

      if (inTransaction && dialect.name === 'sqlite') {
        const control = findTransactionControl(executeSql);
        if (control) {
          return err(
            createMigrationQueryError(
              `Migration ${name} was not applied: it contains a ${control} statement. vertz ` +
                'runs each SQLite migration in its own transaction (and turns foreign keys off ' +
                'around a table rebuild), so remove BEGIN, COMMIT, END and ROLLBACK from the file.',
              { sql: executeSql },
            ),
          );
        }
      }

      // Collect all statements that would be executed
      const statements = [...enumValues, ...(rest.trim() ? [rest] : []), recordSql];

      if (options?.dryRun) {
        return ok({
          name,
          sql,
          checksum,
          dryRun: true,
          statements,
        });
      }

      try {
        // New enum values first, each committed on its own (see `splitLeadingEnumValues`),
        // then the migration SQL and its history record.
        for (const statement of enumValues) await queryFn(statement, []);
        let warnings: string[] = [];
        if (inTransaction && dialect.name === 'sqlite') {
          warnings = await applySqliteTransaction(queryFn, rest, recordSql, [name, checksum], name);
        } else if (inTransaction) {
          await inTransactionBlock(queryFn, async () => {
            if (rest.trim()) await queryFn(rest, []);
            await queryFn(recordSql, [name, checksum]);
          });
        } else {
          if (rest.trim()) await queryFn(rest, []);
          await queryFn(recordSql, [name, checksum]);
        }

        return ok({
          name,
          sql,
          checksum,
          dryRun: false,
          statements,
          ...(warnings.length > 0 ? { warnings } : {}),
        });
      } catch (cause) {
        return err(
          createMigrationQueryError(`Failed to apply migration: ${name}`, {
            sql: executeSql,
            cause,
          }),
        );
      }
    },

    async getApplied(
      queryFn: MigrationQueryFn,
    ): Promise<Result<AppliedMigration[], MigrationError>> {
      try {
        const result = await queryFn(
          `SELECT "name", "checksum", "applied_at" FROM "${HISTORY_TABLE}" ORDER BY "id" ASC`,
          [],
        );

        return ok(
          result.rows.map((row) => ({
            name: row.name as string,
            checksum: row.checksum as string,
            appliedAt: new Date(row.applied_at as string),
          })),
        );
      } catch (cause) {
        return err(
          createMigrationQueryError('Failed to retrieve applied migrations', {
            cause,
          }),
        );
      }
    },

    getPending(files: MigrationFile[], applied: AppliedMigration[]): MigrationFile[] {
      const appliedNames = new Set(applied.map((a) => a.name));
      return files
        .filter((f) => !appliedNames.has(f.name))
        .sort((a, b) => a.timestamp - b.timestamp);
    },

    async detectDrift(files: MigrationFile[], applied: AppliedMigration[]): Promise<string[]> {
      const drifted: string[] = [];
      const appliedMap = new Map(applied.map((a) => [a.name, a.checksum]));

      for (const file of files) {
        const appliedChecksum = appliedMap.get(file.name);
        if (appliedChecksum && appliedChecksum !== (await computeChecksum(file.sql))) {
          drifted.push(file.name);
        }
      }

      return drifted;
    },

    detectOutOfOrder(files: MigrationFile[], applied: AppliedMigration[]): string[] {
      if (applied.length === 0) return [];

      const appliedNames = new Set(applied.map((a) => a.name));
      const lastApplied = applied[applied.length - 1];
      if (!lastApplied) return [];

      // Find the timestamp of the last applied migration
      const lastAppliedFile = files.find((f) => f.name === lastApplied.name);
      if (!lastAppliedFile) return [];

      // Any pending migration with a timestamp less than the last applied is out-of-order
      return files
        .filter((f) => !appliedNames.has(f.name) && f.timestamp < lastAppliedFile.timestamp)
        .map((f) => f.name);
    },
  };
}
