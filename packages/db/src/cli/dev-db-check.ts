import type { Dialect } from '../dialect';
import type { DiffChange, MigrationQueryFn, SchemaSnapshot } from '../migration';
import type { ColumnSnapshot, TableSnapshot } from '../migration/snapshot';
import {
  type CreatedObject,
  columnSqlType,
  generateMigrationStatements,
  type MigrationStatement,
  renderDefaultExpr,
  sqliteAddColumnLimit,
} from '../migration/sql-generator';
import { camelToSnake } from '../sql/casing';
import { sameColumnType } from './status';

/**
 * What `vertz db migrate` runs on the development database for a migration file: the file's
 * statements minus what the database already has, plus the columns a table the dev sync
 * created still lacks. `problems` lists objects the database has, but not as the file creates
 * them; with any problem, nothing may run or be recorded. `warnings` lists columns whose only
 * difference is their default: that changes no stored data, so the migration still runs.
 */
export interface DevDatabasePlan {
  statements: string[];
  problems: string[];
  warnings: string[];
}

interface PlanContext {
  queryFn: MigrationQueryFn;
  schema: SchemaSnapshot;
  live: SchemaSnapshot;
  dialect: Dialect;
}

/** Plan the statements of a migration file for the development database `live`. */
export async function planDevDatabase(
  statements: MigrationStatement[],
  ctx: PlanContext,
): Promise<DevDatabasePlan> {
  const plan: DevDatabasePlan = { statements: [], problems: [], warnings: [] };
  // Enum values the file adds itself (`ALTER TYPE ... ADD VALUE`).
  const addedValues = new Set(
    statements.flatMap(({ creates }) =>
      creates?.kind === 'enumValue' ? [`${creates.name}:${creates.value}`] : [],
    ),
  );
  for (const statement of statements) {
    if (statement.renames) {
      await planRename(statement, statement.renames, ctx, plan);
    } else if (!statement.creates || !existsInDatabase(statement.creates, ctx.live)) {
      plan.statements.push(statement.sql);
    } else {
      await planExisting(statement.creates, ctx, plan, addedValues);
    }
  }
  return plan;
}

/** Whether the live database (as introspected) has an object of that name. */
function existsInDatabase(object: CreatedObject, live: SchemaSnapshot): boolean {
  switch (object.kind) {
    case 'table':
      return object.table in live.tables;
    case 'column':
      return object.column in (live.tables[object.table]?.columns ?? {});
    case 'index':
      return (live.tables[object.table]?.indexes ?? []).some((index) => index.name === object.name);
    case 'enum':
      return object.name in live.enums;
    case 'enumValue':
      return live.enums[object.name]?.includes(object.value) ?? false;
  }
}

/**
 * A `RENAME COLUMN` runs unless `from` is gone and `to` exists (renamed already, e.g. by
 * hand): then it is skipped when `to` is what the file declares.
 */
async function planRename(
  statement: MigrationStatement,
  rename: NonNullable<MigrationStatement['renames']>,
  ctx: PlanContext,
  plan: DevDatabasePlan,
): Promise<void> {
  const liveColumns = ctx.live.tables[rename.table]?.columns ?? {};
  if (rename.from in liveColumns || !(rename.to in liveColumns)) {
    plan.statements.push(statement.sql);
    return;
  }
  await checkColumn(rename.table, rename.to, ctx, plan);
}

/** An object the file creates already exists: skip it if it matches, else report it. */
async function planExisting(
  object: CreatedObject,
  ctx: PlanContext,
  plan: DevDatabasePlan,
  addedValues: ReadonlySet<string>,
): Promise<void> {
  switch (object.kind) {
    case 'table':
      await planExistingTable(object.table, ctx, plan);
      return;
    case 'column':
      await checkColumn(object.table, object.column, ctx, plan);
      return;
    case 'index': {
      const index = ctx.live.tables[object.table]?.indexes.find((i) => i.name === object.name);
      const differences: string[] = [];
      if (index && index.columns.join(', ') !== object.columns.join(', ')) {
        differences.push(
          `columns (${index.columns.join(', ')}), the file indexes (${object.columns.join(', ')})`,
        );
      }
      if (index && (index.unique === true) !== object.unique) {
        differences.push(
          object.unique ? 'not unique, the file makes it unique' : 'unique, the file does not',
        );
      }
      if (differences.length > 0) {
        plan.problems.push(`index ${object.name} on ${object.table}: ${differences.join('; ')}`);
      }
      return;
    }
    case 'enum': {
      const declared = declaredEnum(ctx.schema, object.name) ?? [];
      const liveValues = ctx.live.enums[object.name] ?? [];
      const missing = declared.filter(
        (value) => !liveValues.includes(value) && !addedValues.has(`${object.name}:${value}`),
      );
      if (missing.length > 0) {
        plan.problems.push(`enum ${object.name}: lacks the values ${missing.join(', ')}`);
      }
      return;
    }
    case 'enumValue':
      return;
  }
}

/**
 * A table the file creates already exists (the dev sync created it). Its columns must match
 * the file; the columns it lacks are added in place where the database can add them.
 */
async function planExistingTable(
  tableName: string,
  ctx: PlanContext,
  plan: DevDatabasePlan,
): Promise<void> {
  const declared = declaredTable(ctx.schema, tableName);
  const liveTable = ctx.live.tables[tableName];
  if (!declared || !liveTable) return;
  const [tableKey, table] = declared;

  const missing: string[] = [];
  for (const [columnKey] of Object.entries(table.columns)) {
    const column = camelToSnake(columnKey);
    if (column in liveTable.columns) await checkColumn(tableName, column, ctx, plan);
    else missing.push(columnKey);
  }

  for (const fk of table.foreignKeys) {
    if (missing.includes(fk.column)) continue; // added below, with its REFERENCES
    const column = camelToSnake(fk.column);
    const target = `${camelToSnake(fk.targetTable)}.${camelToSnake(fk.targetColumn)}`;
    const present = liveTable.foreignKeys.some(
      (live) =>
        live.column === column &&
        `${camelToSnake(live.targetTable)}.${camelToSnake(live.targetColumn)}` === target,
    );
    if (!present) {
      plan.problems.push(`${tableName}.${column}: lacks its foreign key to ${target}`);
    }
  }

  if (missing.length === 0) return;

  if (ctx.dialect.name === 'sqlite') {
    const { rows } = await ctx.queryFn(`SELECT 1 FROM "${tableName}" LIMIT 1`, []);
    let addable = true;
    for (const columnKey of missing) {
      const column = table.columns[columnKey] as ColumnSnapshot;
      const limit = sqliteAddColumnLimit(columnKey, column, table, {
        tableHasRows: rows.length > 0,
      });
      if (limit) {
        addable = false;
        plan.problems.push(
          `${tableName}.${camelToSnake(columnKey)}: missing, and SQLite can't add it to the ` +
            `existing table: ${limit.reason}`,
        );
      }
    }
    if (!addable) return;
  }

  const changes: DiffChange[] = missing.map((column) => ({
    type: 'column_added',
    table: tableKey,
    column,
  }));
  const added = generateMigrationStatements(
    changes,
    { tables: ctx.schema.tables, enums: ctx.schema.enums },
    ctx.dialect,
  );
  for (const statement of added) {
    if (!statement.creates || !existsInDatabase(statement.creates, ctx.live)) {
      plan.statements.push(statement.sql);
    }
  }
}

/**
 * The live column `table.column` must be what the file declares. A column that differs only
 * in its default is a warning: the default changes no stored data.
 */
async function checkColumn(
  table: string,
  column: string,
  ctx: PlanContext,
  plan: DevDatabasePlan,
): Promise<void> {
  const declaredEntry = declaredTable(ctx.schema, table);
  const declared = declaredEntry
    ? Object.entries(declaredEntry[1].columns).find(([key]) => camelToSnake(key) === column)?.[1]
    : undefined;
  const live = ctx.live.tables[table]?.columns[column];
  if (!declared || !live) return;
  const differences = columnDifferences(declared, live, ctx.dialect, ctx.schema.enums);
  let defaults = defaultDifference(declared, live, ctx.dialect);
  if (defaults && (await sameValueInDatabase(defaults, ctx))) defaults = undefined;
  const defaultText = defaults
    ? defaults.live === undefined
      ? `no default, the file sets DEFAULT ${defaults.expected}`
      : `DEFAULT ${defaults.live}, the file sets DEFAULT ${defaults.expected}`
    : undefined;
  if (differences.length > 0) {
    plan.problems.push(
      `${table}.${column}: ${[...differences, defaultText].filter(Boolean).join('; ')}`,
    );
  } else if (defaultText) {
    plan.warnings.push(
      `${table}.${column}: ${defaultText}. The development database keeps its default; ` +
        '`vertz db reset` rebuilds it from the migration files.',
    );
  }
}

/**
 * How the live column differs from the declared one, as far as both dialects can tell:
 * type, primary key, nullability and `UNIQUE` (the default: see `defaultDifference`).
 */
export function columnDifferences(
  declared: ColumnSnapshot,
  live: ColumnSnapshot,
  dialect: Dialect,
  enums: Record<string, string[]>,
): string[] {
  const differences: string[] = [];
  if (!sameColumnType(declared, live, dialect, enums)) {
    const liveType = live.type === 'USER-DEFINED' && live.udtName ? live.udtName : live.type;
    differences.push(
      `type ${liveType}, the file creates ${columnSqlType(declared, dialect, enums)}`,
    );
  }
  if (declared.primary !== live.primary) {
    differences.push(declared.primary ? 'not the primary key' : 'part of the primary key');
  }
  if (!declared.primary && declared.nullable !== live.nullable) {
    differences.push(
      declared.nullable
        ? 'NOT NULL, the file allows NULL'
        : 'allows NULL, the file makes it NOT NULL',
    );
  }
  if (!declared.primary && declared.unique !== live.unique) {
    differences.push(
      declared.unique ? 'not UNIQUE, the file makes it UNIQUE' : 'UNIQUE, the file does not',
    );
  }
  return differences;
}

/** A declared default the live column doesn't have, as SQL: `live` is absent without one. */
export interface DefaultDifference {
  live: string | undefined;
  expected: string;
}

/**
 * Defaults are compared when both are literals (string, number, boolean, NULL). An expression
 * default (`now()`, `gen_random_uuid()`) only has to be present: databases report expressions
 * in their own spelling.
 */
export function defaultDifference(
  declared: ColumnSnapshot,
  live: ColumnSnapshot,
  dialect: Dialect,
): DefaultDifference | undefined {
  if (declared.default === undefined) return undefined;
  const expected = renderDefaultExpr(declared.default, dialect);
  if (live.default === undefined) return { live: undefined, expected };
  const expectedValue = literalValue(expected, dialect);
  const liveValue = literalValue(live.default, dialect);
  if (expectedValue === undefined || liveValue === undefined || expectedValue === liveValue) {
    return undefined;
  }
  return { live: live.default, expected };
}

/**
 * Postgres stores a typed literal default in its canonical form (`'12:00'` as
 * `'12:00:00'::time without time zone`, a uuid in lowercase). Ask the database whether the
 * two literals are the same value of the column's type; `false` when it can't tell.
 */
async function sameValueInDatabase(
  { live, expected }: DefaultDifference,
  ctx: PlanContext,
): Promise<boolean> {
  if (ctx.dialect.name !== 'postgres' || live === undefined) return false;
  try {
    const { rows } = await ctx.queryFn(
      `SELECT (${live}) IS NOT DISTINCT FROM (${expected}) AS "same"`,
      [],
    );
    return rows[0]?.same === true;
  } catch {
    return false;
  }
}

const SQL_STRING = /^'((?:[^']|'')*)'$/;
const SQL_NUMBER = /^[-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?$/i;
/** A trailing Postgres cast: `::text`, `::character varying`, `::"task_status"`, `::text[]`. */
const TRAILING_CAST = /::[a-z_"][\w ."]*(?:\[\])?$/i;

/** A literal default's value, comparable across spellings; `undefined` for expressions. */
function literalValue(expression: string, dialect: Dialect): string | undefined {
  let value = expression.trim();
  for (;;) {
    const next = value
      .replace(TRAILING_CAST, '')
      .replace(/^\((.*)\)$/s, '$1')
      .trim();
    if (next === value) break;
    value = next;
  }
  const string = SQL_STRING.exec(value);
  if (string) {
    const text = (string[1] as string).replace(/''/g, "'");
    return SQL_NUMBER.test(text) ? `n:${Number(text)}` : `s:${text}`;
  }
  if (SQL_NUMBER.test(value)) return `n:${Number(value)}`;
  const keyword = value.toLowerCase();
  if (keyword === 'null') return 'null';
  if (keyword === 'true' || keyword === 'false') {
    return dialect.name === 'sqlite' ? `n:${keyword === 'true' ? 1 : 0}` : keyword;
  }
  return undefined;
}

/** The declared table whose database name is `dbName`, with its snapshot key. */
function declaredTable(
  schema: SchemaSnapshot,
  dbName: string,
): [string, TableSnapshot] | undefined {
  return Object.entries(schema.tables).find(([key]) => camelToSnake(key) === dbName);
}

/** The declared enum whose database name is `dbName`. */
function declaredEnum(schema: SchemaSnapshot, dbName: string): string[] | undefined {
  return Object.entries(schema.enums).find(([key]) => camelToSnake(key) === dbName)?.[1];
}
