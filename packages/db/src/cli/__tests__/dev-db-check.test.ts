import { describe, expect, it } from 'vitest';
import { d } from '../../d';
import { defaultPostgresDialect, defaultSqliteDialect } from '../../dialect';
import { createSnapshot, type MigrationQueryFn, type SchemaSnapshot } from '../../migration';
import type { ColumnSnapshot } from '../../migration/snapshot';
import { generateMigrationStatements } from '../../migration/sql-generator';
import { columnDifferences, defaultDifference, planDevDatabase } from '../dev-db-check';

const noRows: MigrationQueryFn = async () => ({ rows: [], rowCount: 0 });
const empty: SchemaSnapshot = { version: 1, tables: {}, enums: {} };

function column(overrides: Partial<ColumnSnapshot>): ColumnSnapshot {
  return { type: 'text', nullable: true, primary: false, unique: false, ...overrides };
}

/** The schema with tasks.projectId referencing projects.id. */
function withProjectFk(schema: SchemaSnapshot): SchemaSnapshot {
  const tasks = schema.tables.tasks!;
  tasks.foreignKeys = [{ column: 'projectId', targetTable: 'projects', targetColumn: 'id' }];
  return schema;
}

function tableAdded(schema: SchemaSnapshot, table: string) {
  return generateMigrationStatements(
    [{ type: 'table_added', table }],
    { tables: schema.tables, enums: schema.enums },
    defaultPostgresDialect,
  );
}

describe('Feature: planDevDatabase', () => {
  describe('Given a table the file creates exists without a foreign key it declares', () => {
    it('then it reports the missing foreign key', async () => {
      const schema = withProjectFk(
        createSnapshot([
          d.table('projects', { id: d.uuid().primary() }),
          d.table('tasks', { id: d.uuid().primary(), projectId: d.uuid() }),
        ]),
      );
      const live: SchemaSnapshot = {
        ...empty,
        tables: {
          tasks: {
            columns: {
              id: column({ type: 'uuid', nullable: false, primary: true }),
              project_id: column({ type: 'uuid', nullable: false }),
            },
            indexes: [],
            foreignKeys: [],
            _metadata: {},
          },
        },
      };

      const plan = await planDevDatabase(tableAdded(schema, 'tasks'), {
        queryFn: noRows,
        schema,
        live,
        dialect: defaultPostgresDialect,
      });

      expect(plan.problems).toEqual(['tasks.project_id: lacks its foreign key to projects.id']);
    });
  });

  describe('Given a table the file creates exists without a foreign key column', () => {
    it('then it adds the column with its REFERENCES', async () => {
      const schema = withProjectFk(
        createSnapshot([
          d.table('projects', { id: d.uuid().primary() }),
          d.table('tasks', {
            id: d.uuid().primary(),
            projectId: d.uuid().nullable(),
          }),
        ]),
      );
      const live: SchemaSnapshot = {
        ...empty,
        tables: {
          tasks: {
            columns: { id: column({ type: 'uuid', nullable: false, primary: true }) },
            indexes: [],
            foreignKeys: [],
            _metadata: {},
          },
        },
      };

      const plan = await planDevDatabase(tableAdded(schema, 'tasks'), {
        queryFn: noRows,
        schema,
        live,
        dialect: defaultPostgresDialect,
      });

      expect(plan.problems).toEqual([]);
      expect(plan.statements).toEqual([
        'ALTER TABLE "tasks" ADD COLUMN "project_id" uuid REFERENCES "projects" ("id");',
      ]);
    });
  });

  describe('Given an index the file creates exists on other columns', () => {
    it('then it reports both column lists', async () => {
      const schema = createSnapshot([
        d.table(
          'tasks',
          { id: d.uuid().primary(), a: d.text(), b: d.text() },
          {
            indexes: [d.index(['a', 'b'], { name: 'idx_ab' })],
          },
        ),
      ]);
      const live: SchemaSnapshot = {
        ...empty,
        tables: {
          tasks: {
            columns: {},
            indexes: [{ name: 'idx_ab', columns: ['a'], unique: false }],
            foreignKeys: [],
            _metadata: {},
          },
        },
      };

      const plan = await planDevDatabase(
        tableAdded(schema, 'tasks').filter((s) => s.creates?.kind === 'index'),
        { queryFn: noRows, schema, live, dialect: defaultPostgresDialect },
      );

      expect(plan.problems).toEqual([
        'index idx_ab on tasks: columns (a), the file indexes (a, b)',
      ]);
    });
  });

  describe('Given an enum the file creates exists with fewer values', () => {
    it('then it reports the values it lacks', async () => {
      const schema = createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          status: d.enum('taskStatus', ['open', 'done']),
        }),
      ]);
      const live: SchemaSnapshot = { ...empty, enums: { task_status: ['open'] } };

      const plan = await planDevDatabase(
        tableAdded(schema, 'tasks').filter((s) => s.creates?.kind === 'enum'),
        { queryFn: noRows, schema, live, dialect: defaultPostgresDialect },
      );

      expect(plan.problems).toEqual(['enum task_status: lacks the values done']);
    });
  });
});

describe('Feature: planDevDatabase and literal defaults', () => {
  const schema = createSnapshot([
    d.table('notes', { id: d.uuid().primary(), label: d.text().default('a') }),
  ]);
  const live: SchemaSnapshot = {
    ...empty,
    tables: {
      notes: {
        columns: {
          id: column({ type: 'uuid', nullable: false, primary: true }),
          label: column({ nullable: false, default: "'b'::text" }),
        },
        indexes: [],
        foreignKeys: [],
        _metadata: {},
      },
    },
  };
  const warning =
    "notes.label: DEFAULT 'b'::text, the file sets DEFAULT 'a'. The development database " +
    'keeps its default; `vertz db reset` rebuilds it from the migration files.';

  describe('Given Postgres says the two defaults differ', () => {
    it('then it warns instead of refusing and skips the table', async () => {
      const queryFn: MigrationQueryFn = async () => ({ rows: [{ same: false }], rowCount: 1 });

      const plan = await planDevDatabase(tableAdded(schema, 'notes'), {
        queryFn,
        schema,
        live,
        dialect: defaultPostgresDialect,
      });

      expect(plan).toEqual({ statements: [], problems: [], warnings: [warning] });
    });
  });

  describe('Given Postgres says the two defaults are the same value', () => {
    it('then it neither warns nor refuses', async () => {
      const queries: string[] = [];
      const queryFn: MigrationQueryFn = async (sql) => {
        queries.push(sql);
        return { rows: [{ same: true }], rowCount: 1 };
      };

      const plan = await planDevDatabase(tableAdded(schema, 'notes'), {
        queryFn,
        schema,
        live,
        dialect: defaultPostgresDialect,
      });

      expect(plan).toEqual({ statements: [], problems: [], warnings: [] });
      expect(queries).toEqual([`SELECT ('b'::text) IS NOT DISTINCT FROM ('a') AS "same"`]);
    });
  });

  describe('Given Postgres cannot compare the two defaults', () => {
    it('then it warns instead of refusing', async () => {
      const queryFn: MigrationQueryFn = async () => {
        throw new Error('operator does not exist: json = unknown');
      };

      const plan = await planDevDatabase(tableAdded(schema, 'notes'), {
        queryFn,
        schema,
        live,
        dialect: defaultPostgresDialect,
      });

      expect(plan.warnings).toEqual([warning]);
      expect(plan.problems).toEqual([]);
    });
  });
});

describe('Feature: columnDifferences', () => {
  it('reports a primary key the file does not declare', () => {
    expect(
      columnDifferences(column({}), column({ primary: true }), defaultPostgresDialect, {}),
    ).toEqual(['part of the primary key']);
  });

  it('reports a missing primary key', () => {
    expect(
      columnDifferences(
        column({ primary: true, nullable: false }),
        column({ nullable: false }),
        defaultPostgresDialect,
        {},
      ),
    ).toEqual(['not the primary key']);
  });

  it('reports a UNIQUE the file does not declare', () => {
    expect(
      columnDifferences(column({}), column({ unique: true }), defaultPostgresDialect, {}),
    ).toEqual(['UNIQUE, the file does not']);
  });

  it('leaves the default to defaultDifference', () => {
    expect(
      columnDifferences(
        column({ default: "'low'" }),
        column({ default: "'high'::text" }),
        defaultPostgresDialect,
        {},
      ),
    ).toEqual([]);
  });
});

describe('Feature: defaultDifference', () => {
  it.each([
    ["'low'", "'low'::text"],
    ['-1', "'-1'::integer"],
    ["'x'", "('x'::character varying)"],
    ['NULL', 'null'],
    ['now()', 'CURRENT_TIMESTAMP'],
  ])('treats Postgres default %s as the database default %s', (declared, live) => {
    expect(
      defaultDifference(
        column({ default: declared }),
        column({ default: live }),
        defaultPostgresDialect,
      ),
    ).toBeUndefined();
  });

  it.each([
    ['false', '0'],
    ['true', 'TRUE'],
    ["'now()'", "'now()'"],
  ])('treats SQLite default %s as the database default %s', (declared, live) => {
    expect(
      defaultDifference(
        column({ type: 'boolean', default: declared }),
        column({ type: 'integer', default: live }),
        defaultSqliteDialect,
      ),
    ).toBeUndefined();
  });

  it('reports different literal defaults with both values', () => {
    expect(
      defaultDifference(
        column({ default: "'low'" }),
        column({ default: "'high'::text" }),
        defaultPostgresDialect,
      ),
    ).toEqual({ live: "'high'::text", expected: "'low'" });
  });

  it('reports a default the database lacks', () => {
    expect(
      defaultDifference(column({ default: "'low'" }), column({}), defaultPostgresDialect),
    ).toEqual({ live: undefined, expected: "'low'" });
  });
});
