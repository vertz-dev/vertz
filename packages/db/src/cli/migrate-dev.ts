import type { Dialect } from '../dialect';
import { defaultPostgresDialect } from '../dialect';
import { DbError } from '../errors/db-error';
import type {
  CollisionInfo,
  DiffChange,
  Journal,
  MigrationQueryFn,
  SchemaSnapshot,
} from '../migration';
import {
  addJournalEntry,
  computeChecksum,
  computeDiff,
  createJournal,
  createMigrationRunner,
  detectCollisions,
  formatMigrationFilename,
  nextMigrationNumber,
} from '../migration';
import { introspectPostgres, introspectSqlite } from '../migration/introspect';
import { generateMigrationStatements, sqliteAddColumnLimit } from '../migration/sql-generator';
import { camelToSnake } from '../sql/casing';
import { diffRlsPolicies } from '../migration/rls-differ';
import type { RlsPolicyInput, RlsSnapshot } from '../migration/rls-snapshot';
import { generateRlsMigrationSql } from '../migration/rls-sql-generator';
import { planDevDatabase } from './dev-db-check';

/** `vertz db migrate` could not apply the new migration to the development database. */
export class MigrationApplyError extends DbError {
  readonly code = 'MIGRATION_APPLY_FAILED';
}

/**
 * `vertz db migrate` cannot generate a migration for the schema change on this database
 * (e.g. a column SQLite cannot add to an existing table). Nothing is written or applied.
 */
export class UnsupportedMigrationError extends DbError {
  readonly code = 'MIGRATION_UNSUPPORTED';
}

/** Where the docs list what SQLite migrations can't do and the alternatives. */
export const SQLITE_LIMITS_DOCS = 'https://docs.vertz.dev/guides/db/migrations#sqlite-limits';

/** Columns SQLite's `ALTER TABLE ... ADD COLUMN` cannot add, as an error to throw. */
function sqliteColumnLimitError(
  changes: DiffChange[],
  tables: SchemaSnapshot['tables'],
): UnsupportedMigrationError | undefined {
  const lines: string[] = [];
  for (const change of changes) {
    if (change.type !== 'column_added' || !change.table || !change.column) continue;
    const table = tables[change.table];
    const column = table?.columns[change.column];
    if (!table || !column) continue;
    const limit = sqliteAddColumnLimit(change.column, column, table);
    if (limit)
      lines.push(`  - ${change.table}.${change.column}: ${limit.reason}. Instead, ${limit.hint}.`);
  }
  if (lines.length === 0) return undefined;
  return new UnsupportedMigrationError(
    'No migration was written or applied: SQLite cannot add these columns to an existing ' +
      `table, and vertz does not rebuild tables:\n${lines.join('\n')}\n` +
      `See ${SQLITE_LIMITS_DOCS}`,
  );
}

/**
 * A rename the development database can't take: both the old and the new column exist there
 * (the dev sync or someone added the new one). Running the file's `RENAME COLUMN` would fail,
 * and anything else (dropping or filling a column) is not in the file. When only the new
 * column exists, the rename was applied already (see `planDevDatabase`).
 */
function renameConflict(
  changes: DiffChange[],
  live: SchemaSnapshot,
  filename: string,
): MigrationApplyError | undefined {
  for (const change of changes) {
    if (change.type !== 'column_renamed' || !change.table || !change.oldColumn) continue;
    if (!change.newColumn) continue;
    const liveTable = live.tables[camelToSnake(change.table)];
    const oldColumn = camelToSnake(change.oldColumn);
    const newColumn = camelToSnake(change.newColumn);
    if (!liveTable || !(oldColumn in liveTable.columns) || !(newColumn in liveTable.columns)) {
      continue;
    }
    const from = `${change.table}.${change.oldColumn}`;
    const to = `${change.table}.${change.newColumn}`;
    return new MigrationApplyError(
      `Migration ${filename} was not applied: it renames ${from} to ${to}, but ${to} already ` +
        `exists in the development database next to ${from}. vertz db migrate only runs the ` +
        `statements of the migration file, so it neither drops ${to} nor copies data into it. ` +
        `Move any values you need from ${to} into ${from}, drop ${to} from the development ` +
        'database, then run `vertz db migrate` again. No migration file was written.',
    );
  }
  return undefined;
}

function causeMessage(error: { message: string; cause?: unknown }): string {
  const cause = error.cause;
  return cause instanceof Error ? cause.message : cause ? String(cause) : error.message;
}

export interface RenameSuggestion {
  table: string;
  oldColumn: string;
  newColumn: string;
  confidence: number;
}

export interface MigrateDevOptions {
  queryFn: MigrationQueryFn;
  currentSnapshot: SchemaSnapshot;
  previousSnapshot: SchemaSnapshot;
  migrationName?: string;
  existingFiles: string[];
  migrationsDir: string;
  writeFile: (path: string, content: string) => Promise<void>;
  readFile?: (path: string) => Promise<string>;
  dryRun: boolean;
  /** RLS policy definitions from codegen — when provided, RLS changes are included in the migration. */
  rlsPolicies?: RlsPolicyInput;
  /** The database's SQL dialect. Default: Postgres. */
  dialect?: Dialect;
}

export interface MigrateDevResult {
  migrationFile: string;
  sql: string;
  appliedAt?: Date;
  dryRun: boolean;
  renames?: RenameSuggestion[];
  collisions?: CollisionInfo[];
  snapshot: SchemaSnapshot;
  /** Things to tell the developer that didn't stop the migration. Absent when there is none. */
  warnings?: string[];
}

function toKebab(str: string): string {
  return str.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
}

export function generateMigrationName(changes: DiffChange[]): string {
  if (changes.length === 0) return 'empty-migration';

  if (changes.length === 1) {
    const change = changes[0]!;
    switch (change.type) {
      case 'table_added':
        return `add-${toKebab(change.table!)}-table`;
      case 'table_removed':
        return `drop-${toKebab(change.table!)}-table`;
      case 'column_added':
        return `add-${toKebab(change.column!)}-to-${toKebab(change.table!)}`;
      case 'column_removed':
        return `drop-${toKebab(change.column!)}-from-${toKebab(change.table!)}`;
      case 'column_altered':
        return `alter-${toKebab(change.column!)}-in-${toKebab(change.table!)}`;
      case 'column_renamed':
        return `rename-${toKebab(change.oldColumn!)}-to-${toKebab(change.newColumn!)}-in-${toKebab(change.table!)}`;
      case 'index_added':
        return `add-index-to-${toKebab(change.table!)}`;
      case 'index_removed':
        return `drop-index-from-${toKebab(change.table!)}`;
      case 'enum_added':
        return `add-${toKebab(change.enumName!)}-enum`;
      case 'enum_removed':
        return `drop-${toKebab(change.enumName!)}-enum`;
      case 'enum_altered':
        return `alter-${toKebab(change.enumName!)}-enum`;
    }
  }

  // Multiple changes of same type on same table
  const tables = new Set(changes.map((c) => c.table).filter(Boolean));
  const types = new Set(changes.map((c) => c.type));

  if (tables.size === 1 && types.size === 1) {
    const table = [...tables][0]!;
    const type = [...types][0]!;
    switch (type) {
      case 'column_added':
        return `add-columns-to-${toKebab(table)}`;
      case 'column_removed':
        return `drop-columns-from-${toKebab(table)}`;
      default:
        return `update-${toKebab(table)}`;
    }
  }

  return 'update-schema';
}

/**
 * Generate a migration from schema diff, optionally apply it.
 *
 * In dry-run mode, generates SQL and returns it WITHOUT applying or writing files.
 */
export async function migrateDev(options: MigrateDevOptions): Promise<MigrateDevResult> {
  const dialect = options.dialect ?? defaultPostgresDialect;
  const diff = computeDiff(options.previousSnapshot, options.currentSnapshot);

  if (dialect.name === 'sqlite') {
    const unsupported = sqliteColumnLimitError(diff.changes, options.currentSnapshot.tables);
    if (unsupported) throw unsupported;
  }

  const statements = generateMigrationStatements(
    diff.changes,
    {
      tables: options.currentSnapshot.tables,
      enums: options.currentSnapshot.enums,
    },
    dialect,
  );
  let sql = statements.map((statement) => statement.sql).join('\n\n');

  // Generate RLS policy changes if rlsPolicies are provided
  let rlsSnapshot: RlsSnapshot | undefined;
  let rlsSql = '';
  if (options.rlsPolicies) {
    // Build current RLS snapshot from the input
    rlsSnapshot = rlsPolicyInputToSnapshot(options.rlsPolicies);

    // Previous RLS state (from previous snapshot, or empty for old snapshots)
    const previousRls: RlsSnapshot = options.previousSnapshot.rls ?? { version: 1, tables: {} };

    const rlsChanges = diffRlsPolicies(previousRls, rlsSnapshot);
    if (rlsChanges.length > 0) {
      rlsSql = generateRlsMigrationSql(rlsChanges);
      sql = sql ? `${sql}\n\n${rlsSql}` : rlsSql;
    }
  }

  // Extract rename suggestions
  const renames: RenameSuggestion[] = diff.changes
    .filter((c) => c.type === 'column_renamed')
    .map((c) => ({
      table: c.table as string,
      oldColumn: c.oldColumn as string,
      newColumn: c.newColumn as string,
      confidence: c.confidence as number,
    }));

  const migrationName = options.migrationName ?? generateMigrationName(diff.changes);
  const num = nextMigrationNumber(options.existingFiles);
  const filename = formatMigrationFilename(num, migrationName);
  const filePath = `${options.migrationsDir}/${filename}`;

  // Read journal for collision detection
  const journalPath = `${options.migrationsDir}/_journal.json`;
  let journal: Journal;
  try {
    const content = options.readFile
      ? await options.readFile(journalPath)
      : '{"version":1,"migrations":[]}';
    journal = JSON.parse(content) as Journal;
  } catch {
    journal = createJournal();
  }

  // Detect collisions between journal entries and existing files
  const collisions = detectCollisions(journal, options.existingFiles);

  // Build result snapshot with RLS state included
  const resultSnapshot: SchemaSnapshot = rlsSnapshot
    ? { ...options.currentSnapshot, rls: rlsSnapshot }
    : options.currentSnapshot;

  if (options.dryRun) {
    return {
      migrationFile: filename,
      sql,
      dryRun: true,
      renames: renames.length > 0 ? renames : undefined,
      collisions: collisions.length > 0 ? collisions : undefined,
      snapshot: resultSnapshot,
    };
  }

  // Apply to the development database first: when it fails, nothing is written, so the
  // next run generates the same migration again.
  const runner = createMigrationRunner({ dialect });
  const created = await runner.createHistoryTable(options.queryFn);
  if (!created.ok) {
    throw new MigrationApplyError(
      `Migration ${filename} was not applied: ${causeMessage(created.error)}`,
      { cause: created.error },
    );
  }

  // `vertz dev` / `vertz db push` may already have added some of these changes. Run the
  // file's own statements, skipping only those that add something the database already has;
  // never anything the file doesn't say. Then record the whole file as applied.
  const introspect = dialect.name === 'sqlite' ? introspectSqlite : introspectPostgres;
  const live = await introspect(options.queryFn);
  const conflict = renameConflict(diff.changes, live, filename);
  if (conflict) throw conflict;
  const plan = await planDevDatabase(statements, {
    queryFn: options.queryFn,
    schema: options.currentSnapshot,
    live,
    dialect,
  });
  if (plan.problems.length > 0) {
    throw new MigrationApplyError(
      `Migration ${filename} was not applied: the development database already has these ` +
        `objects, but not as the migration file creates them:\n` +
        plan.problems.map((problem) => `  - ${problem}`).join('\n') +
        '\nvertz db migrate would record the migration as applied without its effect. ' +
        'Bring the development database in line with the file (in development, ' +
        '`vertz db reset` rebuilds it from the migration files), then run `vertz db migrate` ' +
        'again. No migration file was written.',
    );
  }
  let pendingSql = plan.statements.join('\n\n');
  if (rlsSql) pendingSql = pendingSql ? `${pendingSql}\n\n${rlsSql}` : rlsSql;

  const applied = await runner.apply(options.queryFn, sql, filename, { executeSql: pendingSql });
  if (!applied.ok) {
    throw new MigrationApplyError(
      `Migration ${filename} was not applied: ${causeMessage(applied.error)}. ` +
        'No migration file was written; fix the problem and run `vertz db migrate` again.',
      { cause: applied.error },
    );
  }

  const warnings = [...plan.warnings, ...(applied.data.warnings ?? [])];

  // Write migration file
  await options.writeFile(filePath, sql);

  // Write journal entry
  const checksum = await computeChecksum(sql);
  journal = addJournalEntry(journal, {
    name: filename,
    description: migrationName,
    createdAt: new Date().toISOString(),
    checksum,
  });
  await options.writeFile(journalPath, JSON.stringify(journal, null, 2));

  // Write snapshot (including RLS state if present)
  const snapshotPath = `${options.migrationsDir}/_snapshot.json`;
  await options.writeFile(snapshotPath, JSON.stringify(resultSnapshot, null, 2));

  return {
    migrationFile: filename,
    sql,
    appliedAt: new Date(),
    dryRun: false,
    renames: renames.length > 0 ? renames : undefined,
    collisions: collisions.length > 0 ? collisions : undefined,
    snapshot: resultSnapshot,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

/** Converts RlsPolicyInput (from codegen) to an RlsSnapshot (for storage/diffing). */
function rlsPolicyInputToSnapshot(input: RlsPolicyInput): RlsSnapshot {
  const tables: RlsSnapshot['tables'] = {};
  for (const [tableName, tableInput] of Object.entries(input.tables)) {
    tables[tableName] = {
      rlsEnabled: tableInput.enableRls,
      policies: tableInput.policies.map((p) => ({ ...p })),
    };
  }
  return { version: 1, tables };
}
