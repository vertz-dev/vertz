import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalSqliteDriver, sqliteMigrationQueryFn } from '../../client/sqlite-driver';
import { d } from '../../d';
import { defaultSqliteDialect } from '../../dialect';
import { createSnapshot, type MigrationQueryFn, type SchemaSnapshot } from '../../migration';
import { migrateDeploy } from '../migrate-deploy';
import { migrateDev } from '../migrate-dev';
import { push } from '../push';
import { migrateStatus } from '../status';

const empty: SchemaSnapshot = { version: 1, tables: {}, enums: {} };

function tasksV2(): SchemaSnapshot {
  return createSnapshot([
    d.table('tasks', {
      id: d.uuid().primary(),
      title: d.text(),
      completed: d.boolean().default(false),
      priority: d.integer().default(0),
    }),
  ]);
}

function tasksV1(): SchemaSnapshot {
  return createSnapshot([
    d.table('tasks', {
      id: d.uuid().primary(),
      title: d.text(),
      completed: d.boolean().default(false),
    }),
  ]);
}

describe('Feature: vertz db migrate, status and deploy on SQLite', () => {
  let dir: string;
  let close: () => Promise<void>;
  let queryFn: MigrationQueryFn;
  let files: Map<string, string>;

  async function open(name: string): Promise<void> {
    const driver = await createLocalSqliteDriver(join(dir, name));
    queryFn = sqliteMigrationQueryFn(driver);
    close = () => driver.close();
  }

  function migrate(previous: SchemaSnapshot, current: SchemaSnapshot, name: string) {
    return migrateDev({
      queryFn,
      currentSnapshot: current,
      previousSnapshot: previous,
      migrationName: name,
      existingFiles: [...files.keys()].filter((f) => f.endsWith('.sql')),
      migrationsDir: 'migrations',
      writeFile: async (path, content) => {
        files.set(path.slice('migrations/'.length), content);
      },
      readFile: async (path) =>
        files.get(path.slice('migrations/'.length)) ?? '{"version":1,"migrations":[]}',
      dryRun: false,
      dialect: defaultSqliteDialect,
    });
  }

  function migrationFiles() {
    return [...files.entries()]
      .filter(([name]) => name.endsWith('.sql'))
      .map(([name, sql]) => ({ name, sql, timestamp: Number.parseInt(name, 10) }));
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'vertz-sqlite-migrations-'));
    files = new Map();
    await open('dev.db');
  });

  afterEach(async () => {
    await close();
    rmSync(dir, { recursive: true, force: true });
  });

  describe('Given a fresh SQLite database', () => {
    describe('When db migrate creates the first migration', () => {
      it('then the file uses SQLite types and the migration is recorded', async () => {
        await migrate(empty, tasksV1(), 'init');

        const sql = files.get('0001_init.sql') ?? '';
        expect(sql).toContain('"id" TEXT NOT NULL');
        expect(sql).toContain('"completed" INTEGER NOT NULL DEFAULT 0');
        const { rows } = await queryFn('SELECT "name" FROM "_vertz_migrations"', []);
        expect(rows).toEqual([{ name: '0001_init.sql' }]);
      });
    });

    describe('When db status runs after db migrate', () => {
      it('then nothing is pending', async () => {
        await migrate(empty, tasksV1(), 'init');

        const status = await migrateStatus({
          queryFn,
          migrationFiles: migrationFiles(),
          dialect: defaultSqliteDialect,
        });

        expect(status.ok && status.data.pending).toEqual([]);
      });
    });

    describe('When db deploy applies the migrations to another database', () => {
      it('then it records them there', async () => {
        await migrate(empty, tasksV1(), 'init');
        await close();
        await open('prod.db');

        const result = await migrateDeploy({
          queryFn,
          migrationFiles: migrationFiles(),
          dialect: defaultSqliteDialect,
        });

        expect(result.ok && result.data.applied).toEqual(['0001_init.sql']);
      });
    });
  });

  describe('Given vertz dev (or db push) already added the new column to the database', () => {
    beforeEach(async () => {
      await migrate(empty, tasksV1(), 'init');
      await queryFn(`INSERT INTO "tasks" ("id", "title") VALUES ('1', 'keep me')`, []);
      await push({
        queryFn,
        currentSnapshot: tasksV2(),
        previousSnapshot: tasksV1(),
        dialect: defaultSqliteDialect,
      });
    });

    describe('When db migrate generates the migration for it', () => {
      it('then the file adds the column and the migration is recorded', async () => {
        await migrate(tasksV1(), tasksV2(), 'add-priority');

        expect(files.get('0002_add-priority.sql')).toContain('ADD COLUMN "priority"');
        const { rows } = await queryFn('SELECT "name" FROM "_vertz_migrations" ORDER BY "id"', []);
        expect(rows).toEqual([{ name: '0001_init.sql' }, { name: '0002_add-priority.sql' }]);
      });

      it('then db status reports nothing pending', async () => {
        await migrate(tasksV1(), tasksV2(), 'add-priority');

        const status = await migrateStatus({
          queryFn,
          migrationFiles: migrationFiles(),
          dialect: defaultSqliteDialect,
        });

        expect(status.ok && status.data.pending).toEqual([]);
      });

      it('then db deploy on a fresh database applies both migrations', async () => {
        await migrate(tasksV1(), tasksV2(), 'add-priority');
        await close();
        await open('prod.db');

        const result = await migrateDeploy({
          queryFn,
          migrationFiles: migrationFiles(),
          dialect: defaultSqliteDialect,
        });

        expect(result.ok && result.data.applied).toEqual([
          '0001_init.sql',
          '0002_add-priority.sql',
        ]);
        const { rows } = await queryFn('PRAGMA table_info("tasks")', []);
        expect(rows.map((row) => row.name)).toContain('priority');
      });
    });
  });

  describe('Given a table with rows and new columns SQLite cannot add in place', () => {
    beforeEach(async () => {
      await migrate(empty, tasksV1(), 'init');
      await queryFn(`INSERT INTO "tasks" ("id", "title") VALUES ('1', 'keep me')`, []);
    });

    describe.each([
      ['a default of now', { createdAt: d.timestamp().default('now') }, /tasks\.createdAt/],
      ['an autoUpdate timestamp', { updatedAt: d.timestamp().autoUpdate() }, /tasks\.updatedAt/],
      ['a UNIQUE column', { slug: d.text().nullable().unique() }, /tasks\.slug/],
    ])('When db migrate generates the migration for %s', (_, extra, column) => {
      function tasksWith(): SchemaSnapshot {
        return createSnapshot([
          d.table('tasks', {
            id: d.uuid().primary(),
            title: d.text(),
            completed: d.boolean().default(false),
            ...extra,
          }),
        ]);
      }

      it('then it fails, names the column and points to the SQLite limits', async () => {
        await expect(migrate(tasksV1(), tasksWith(), 'add')).rejects.toThrow(column);
        await expect(migrate(tasksV1(), tasksWith(), 'add')).rejects.toThrow(/#sqlite-limits/);
      });

      it('then it writes no file and leaves the table and its rows as they were', async () => {
        await migrate(tasksV1(), tasksWith(), 'add').catch(() => {});

        expect([...files.keys()].filter((f) => f.endsWith('.sql'))).toEqual(['0001_init.sql']);
        const { rows: columns } = await queryFn('PRAGMA table_info("tasks")', []);
        expect(columns.map((row) => row.name)).toEqual(['id', 'title', 'completed']);
        const { rows } = await queryFn('SELECT "id", "title" FROM "tasks"', []);
        expect(rows).toEqual([{ id: '1', title: 'keep me' }]);
      });
    });
  });

  describe('Given a rename of title to heading and data in title', () => {
    const renamed = () =>
      createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          heading: d.text(),
          completed: d.boolean().default(false),
        }),
      ]);

    beforeEach(async () => {
      await migrate(empty, tasksV1(), 'init');
      await queryFn(`INSERT INTO "tasks" ("id", "title") VALUES ('1', 'keep me')`, []);
    });

    describe('When db migrate runs', () => {
      it('then the column is renamed with its data and db status is clean', async () => {
        await migrate(tasksV1(), renamed(), 'rename');

        const { rows } = await queryFn('SELECT "heading" FROM "tasks"', []);
        expect(rows).toEqual([{ heading: 'keep me' }]);
        const status = await migrateStatus({
          queryFn,
          migrationFiles: migrationFiles(),
          dialect: defaultSqliteDialect,
        });
        expect(status.ok && status.data.pending).toEqual([]);
      });
    });

    describe('When the development database already has heading next to title', () => {
      it('then db migrate refuses and keeps both columns and the data', async () => {
        await queryFn('ALTER TABLE "tasks" ADD COLUMN "heading" TEXT', []);

        await expect(migrate(tasksV1(), renamed(), 'rename')).rejects.toThrow(
          /tasks\.heading already exists/,
        );

        const { rows } = await queryFn('SELECT "title", "heading" FROM "tasks"', []);
        expect(rows).toEqual([{ title: 'keep me', heading: null }]);
        expect([...files.keys()].filter((f) => f.endsWith('.sql'))).toEqual(['0001_init.sql']);
      });
    });
  });

  describe('Given the dev sync created the notes table and it has a row', () => {
    const notesV1 = () =>
      createSnapshot([d.table('notes', { id: d.uuid().primary(), title: d.text() })]);

    beforeEach(async () => {
      await push({
        queryFn,
        currentSnapshot: notesV1(),
        previousSnapshot: empty,
        dialect: defaultSqliteDialect,
      });
      await queryFn(`INSERT INTO "notes" ("id", "title") VALUES ('n1', 'keep me')`, []);
    });

    describe('When the schema adds columns SQLite cannot add and db migrate runs', () => {
      const notesV2 = () =>
        createSnapshot([
          d.table('notes', {
            id: d.uuid().primary(),
            title: d.text(),
            createdAt: d.timestamp().default('now'),
            slug: d.text().unique().nullable(),
          }),
        ]);

      it('then it refuses and names the columns the table lacks', async () => {
        // The dev sync skips both columns: the table stays as it was.
        await expect(migrate(empty, notesV2(), 'notes')).rejects.toThrow(
          /notes\.created_at: missing.*notes\.slug: missing/s,
        );
      });

      it('then it writes no file, records nothing and leaves the row', async () => {
        await migrate(empty, notesV2(), 'notes').catch(() => {});

        expect([...files.keys()]).toEqual([]);
        expect((await queryFn('SELECT "name" FROM "_vertz_migrations"', [])).rows).toEqual([]);
        const { rows } = await queryFn('SELECT * FROM "notes"', []);
        expect(rows).toEqual([{ id: 'n1', title: 'keep me' }]);
      });
    });

    describe('When the schema adds a column SQLite can add and db migrate runs', () => {
      const notesV2 = () =>
        createSnapshot([
          d.table('notes', {
            id: d.uuid().primary(),
            title: d.text(),
            priority: d.integer().default(0),
          }),
        ]);

      it('then it adds the column, records the migration and status shows no drift', async () => {
        await migrate(empty, notesV2(), 'notes');

        const { rows } = await queryFn('SELECT "id", "priority" FROM "notes"', []);
        expect(rows).toEqual([{ id: 'n1', priority: 0 }]);
        const status = await migrateStatus({
          queryFn,
          migrationFiles: migrationFiles(),
          savedSnapshot: notesV2(),
          dialect: defaultSqliteDialect,
        });
        expect(status.ok && status.data.pending).toEqual([]);
        expect(status.ok && status.data.drift).toEqual([]);
      });
    });
  });

  describe('Given the dev sync added priority as a nullable integer', () => {
    const withPriority = () =>
      createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          title: d.text(),
          completed: d.boolean().default(false),
          priority: d.integer().nullable(),
        }),
      ]);
    const changedPriority = () =>
      createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          title: d.text(),
          completed: d.boolean().default(false),
          priority: d.text().default('low'),
        }),
      ]);

    beforeEach(async () => {
      await migrate(empty, tasksV1(), 'init');
      await push({
        queryFn,
        currentSnapshot: withPriority(),
        previousSnapshot: tasksV1(),
        dialect: defaultSqliteDialect,
      });
    });

    describe('When the schema changes it to text with a default and db migrate runs', () => {
      it('then it refuses, naming the type, nullability and default', async () => {
        await expect(migrate(tasksV1(), changedPriority(), 'priority')).rejects.toThrow(
          /tasks\.priority: type integer.*allows NULL.*no default/,
        );
      });

      it('then it writes no file and records nothing', async () => {
        await migrate(tasksV1(), changedPriority(), 'priority').catch(() => {});

        expect([...files.keys()].filter((f) => f.endsWith('.sql'))).toEqual(['0001_init.sql']);
        const { rows } = await queryFn('SELECT "name" FROM "_vertz_migrations"', []);
        expect(rows).toEqual([{ name: '0001_init.sql' }]);
      });
    });

    describe('When the schema keeps it as declared and db migrate runs', () => {
      it('then it skips the ADD COLUMN and records the migration', async () => {
        await migrate(tasksV1(), withPriority(), 'priority');

        const { rows } = await queryFn('SELECT "name" FROM "_vertz_migrations" ORDER BY "id"', []);
        expect(rows).toEqual([{ name: '0001_init.sql' }, { name: '0002_priority.sql' }]);
      });
    });
  });

  describe('Given title was already renamed to heading by hand', () => {
    it('then db migrate treats the rename as applied, keeps the data and records it', async () => {
      const renamed = () =>
        createSnapshot([
          d.table('tasks', {
            id: d.uuid().primary(),
            heading: d.text(),
            completed: d.boolean().default(false),
          }),
        ]);
      await migrate(empty, tasksV1(), 'init');
      await queryFn(`INSERT INTO "tasks" ("id", "title") VALUES ('1', 'keep me')`, []);
      await queryFn('ALTER TABLE "tasks" RENAME COLUMN "title" TO "heading"', []);

      await migrate(tasksV1(), renamed(), 'rename');

      expect((await queryFn('SELECT "heading" FROM "tasks"', [])).rows).toEqual([
        { heading: 'keep me' },
      ]);
      const { rows } = await queryFn('SELECT "name" FROM "_vertz_migrations" ORDER BY "id"', []);
      expect(rows).toEqual([{ name: '0001_init.sql' }, { name: '0002_rename.sql' }]);
    });
  });

  describe('Given a migration file whose second statement fails', () => {
    const broken = {
      name: '0001_audit.sql',
      sql: 'CREATE TABLE "audit" ("id" TEXT);\n\nINSERT INTO "missing" VALUES (1);',
      timestamp: 1,
    };

    describe('When db deploy applies it', () => {
      it('then nothing of the file is left behind and it is not recorded', async () => {
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [broken],
          dialect: defaultSqliteDialect,
        });

        expect(result.ok).toBe(false);
        const { rows } = await queryFn(
          `SELECT "name" FROM sqlite_master WHERE "name" = 'audit'`,
          [],
        );
        expect(rows).toEqual([]);
        expect((await queryFn('SELECT "name" FROM "_vertz_migrations"', [])).rows).toEqual([]);
      });

      it('then the fixed file deploys afterwards', async () => {
        await migrateDeploy({ queryFn, migrationFiles: [broken], dialect: defaultSqliteDialect });

        const fixed = { ...broken, sql: 'CREATE TABLE "audit" ("id" TEXT);' };
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [fixed],
          dialect: defaultSqliteDialect,
        });

        expect(result.ok && result.data.applied).toEqual(['0001_audit.sql']);
      });
    });
  });

  describe('Given a parent table whose child rows cascade on delete', () => {
    const base = {
      name: '0001_init.sql',
      sql:
        'CREATE TABLE "projects" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL);\n\n' +
        'CREATE TABLE "tasks" ("id" TEXT PRIMARY KEY, "project_id" TEXT NOT NULL ' +
        'REFERENCES "projects" ("id") ON DELETE CASCADE);',
      timestamp: 1,
    };
    // SQLite's table-rebuild procedure, written by hand (no BEGIN/COMMIT, no PRAGMA).
    const rebuild = {
      name: '0002_slug.sql',
      sql:
        'CREATE TABLE "projects_new" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, ' +
        '"slug" TEXT NOT NULL UNIQUE DEFAULT \'\');\n\n' +
        'INSERT INTO "projects_new" ("id", "name", "slug") SELECT "id", "name", "id" FROM "projects";\n\n' +
        'DROP TABLE "projects";\n\n' +
        'ALTER TABLE "projects_new" RENAME TO "projects";',
      timestamp: 2,
    };

    beforeEach(async () => {
      await migrateDeploy({ queryFn, migrationFiles: [base], dialect: defaultSqliteDialect });
      await queryFn(`INSERT INTO "projects" VALUES ('p1', 'Website')`, []);
      await queryFn(`INSERT INTO "tasks" VALUES ('t1', 'p1')`, []);
    });

    describe('When db deploy applies a hand-written rebuild of the parent table', () => {
      it('then every child row is kept', async () => {
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [base, rebuild],
          dialect: defaultSqliteDialect,
        });

        expect(result.ok && result.data.applied).toEqual(['0002_slug.sql']);
        const { rows } = await queryFn('SELECT "id", "project_id" FROM "tasks"', []);
        expect(rows).toEqual([{ id: 't1', project_id: 'p1' }]);
      });

      it('then foreign keys are enforced again afterwards', async () => {
        await migrateDeploy({
          queryFn,
          migrationFiles: [base, rebuild],
          dialect: defaultSqliteDialect,
        });

        const { rows } = await queryFn('PRAGMA foreign_keys', []);
        expect(rows).toEqual([{ foreign_keys: 1 }]);
      });
    });

    describe('When db deploy applies a migration that deletes the parent rows', () => {
      const cleanup = { name: '0002_cleanup.sql', sql: 'DELETE FROM "projects";', timestamp: 2 };

      it('then ON DELETE CASCADE deletes the child rows, as on Postgres', async () => {
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [base, cleanup],
          dialect: defaultSqliteDialect,
        });

        expect(result.ok && result.data.applied).toEqual(['0002_cleanup.sql']);
        const { rows } = await queryFn('SELECT "id" FROM "tasks"', []);
        expect(rows).toEqual([]);
      });
    });

    describe('When db deploy applies a rebuild that leaves a child row without its parent', () => {
      // The rebuild copies no rows into the new table, so "t1" loses its parent.
      const orphan = {
        name: '0002_orphan.sql',
        sql:
          'CREATE TABLE "audit" ("id" TEXT);\n\n' +
          'CREATE TABLE "projects_new" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL);\n\n' +
          'DROP TABLE "projects";\n\n' +
          'ALTER TABLE "projects_new" RENAME TO "projects";',
        timestamp: 2,
      };

      it('then it fails and names the table with the broken reference', async () => {
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [base, orphan],
          dialect: defaultSqliteDialect,
        });

        expect(result.ok).toBe(false);
        if (result.ok) return;
        const cause = result.error.cause instanceof Error ? result.error.cause.message : '';
        expect(cause).toMatch(/"tasks".*"projects"/);
      });

      it('then the error says ON DELETE / ON UPDATE actions are off in a rebuild', async () => {
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [base, orphan],
          dialect: defaultSqliteDialect,
        });

        const cause = !result.ok && result.error.cause instanceof Error ? result.error.cause : null;
        expect(cause?.message).toContain(
          'it drops or renames a table, so it runs with foreign keys off: ON DELETE / ON UPDATE ' +
            'actions do not run. Delete or update the child rows in the file.',
        );
      });

      it('then nothing of the file is left behind and it is not recorded', async () => {
        await migrateDeploy({
          queryFn,
          migrationFiles: [base, orphan],
          dialect: defaultSqliteDialect,
        });

        const { rows: projects } = await queryFn('SELECT "id" FROM "projects"', []);
        expect(projects).toEqual([{ id: 'p1' }]);
        const { rows: audit } = await queryFn(
          `SELECT "name" FROM sqlite_master WHERE "name" = 'audit'`,
          [],
        );
        expect(audit).toEqual([]);
        const { rows: history } = await queryFn('SELECT "name" FROM "_vertz_migrations"', []);
        expect(history).toEqual([{ name: '0001_init.sql' }]);
        expect((await queryFn('PRAGMA foreign_keys', [])).rows).toEqual([{ foreign_keys: 1 }]);
      });
    });
  });

  describe('Given a database that already has a child row without its parent', () => {
    const base = {
      name: '0001_init.sql',
      sql:
        'CREATE TABLE "projects" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL);\n\n' +
        'CREATE TABLE "tasks" ("id" TEXT PRIMARY KEY, "project_id" TEXT NOT NULL ' +
        'REFERENCES "projects" ("id") ON DELETE CASCADE);',
      timestamp: 1,
    };
    const rebuild = {
      name: '0002_slug.sql',
      sql:
        'CREATE TABLE "projects_new" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, ' +
        '"slug" TEXT NOT NULL DEFAULT \'\');\n\n' +
        'INSERT INTO "projects_new" ("id", "name") SELECT "id", "name" FROM "projects";\n\n' +
        'DROP TABLE "projects";\n\n' +
        'ALTER TABLE "projects_new" RENAME TO "projects";',
      timestamp: 2,
    };

    beforeEach(async () => {
      await migrateDeploy({ queryFn, migrationFiles: [base], dialect: defaultSqliteDialect });
      await queryFn(`INSERT INTO "projects" VALUES ('p1', 'Website')`, []);
      await queryFn(`INSERT INTO "tasks" VALUES ('t1', 'p1')`, []);
      // Written by a tool that runs with foreign keys off (e.g. the sqlite3 shell).
      await queryFn('PRAGMA foreign_keys = OFF', []);
      await queryFn(`INSERT INTO "tasks" VALUES ('t9', 'ghost')`, []);
      await queryFn('PRAGMA foreign_keys = ON', []);
    });

    describe('When db deploy applies an unrelated CREATE TABLE', () => {
      it('then it is applied', async () => {
        const unrelated = {
          name: '0002_unrelated.sql',
          sql: 'CREATE TABLE "unrelated" ("id" TEXT PRIMARY KEY);',
          timestamp: 2,
        };
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [base, unrelated],
          dialect: defaultSqliteDialect,
        });

        expect(result.ok && result.data.applied).toEqual(['0002_unrelated.sql']);
      });
    });

    describe('When db deploy applies a rebuild that keeps every parent row', () => {
      it('then it is applied and the child rows are kept', async () => {
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [base, rebuild],
          dialect: defaultSqliteDialect,
        });

        expect(result.ok && result.data.applied).toEqual(['0002_slug.sql']);
        const { rows } = await queryFn('SELECT "id" FROM "tasks" ORDER BY "id"', []);
        expect(rows).toEqual([{ id: 't1' }, { id: 't9' }]);
      });

      it('then a warning names the table whose rows already lacked a parent', async () => {
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [base, rebuild],
          dialect: defaultSqliteDialect,
        });

        const warnings = result.ok ? result.data.migrations?.[0]?.warnings : undefined;
        expect(warnings).toEqual([
          '0002_slug.sql: 1 row(s) in "tasks" references "projects" without a matching parent ' +
            'row, already before the migration. `PRAGMA foreign_key_check` lists them.',
        ]);
      });
    });

    describe('When db migrate generates a migration that drops a table', () => {
      it('then it is applied and returns the warning', async () => {
        await queryFn('CREATE TABLE "logs" ("id" TEXT PRIMARY KEY)', []);
        const previous = createSnapshot([d.table('logs', { id: d.text().primary() })]);

        const result = await migrate(previous, empty, 'drop-logs');

        expect(result.warnings).toEqual([
          `${result.migrationFile}: 1 row(s) in "tasks" references "projects" without a ` +
            'matching parent row, already before the migration. `PRAGMA foreign_key_check` ' +
            'lists them.',
        ]);
      });
    });

    describe('When db deploy applies a rebuild that leaves another child row without its parent', () => {
      it('then it fails, counting only the new rows', async () => {
        const dropsRows = {
          ...rebuild,
          sql: rebuild.sql.replace(' FROM "projects";', ' FROM "projects" WHERE 0;'),
        };
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [base, dropsRows],
          dialect: defaultSqliteDialect,
        });

        expect(result.ok).toBe(false);
        const cause = !result.ok && result.error.cause instanceof Error ? result.error.cause : null;
        expect(cause?.message).toMatch(/^foreign key check failed: 1 row\(s\) in "tasks"/);
        const { rows } = await queryFn('SELECT "name" FROM "_vertz_migrations"', []);
        expect(rows).toEqual([{ name: '0001_init.sql' }]);
      });
    });
  });

  describe('Given a migration file with its own transaction statements', () => {
    describe.each([
      [
        'a COMMIT in the middle',
        'CREATE TABLE "a" ("id" TEXT);\nCOMMIT;\nCREATE TABLE "b" ("id" TEXT);',
        /COMMIT/,
      ],
      ['a BEGIN', 'BEGIN;\nCREATE TABLE "a" ("id" TEXT);', /BEGIN/],
      ['an END TRANSACTION', 'CREATE TABLE "a" ("id" TEXT);\nend transaction;', /END/],
      ['a ROLLBACK', 'CREATE TABLE "a" ("id" TEXT);\n-- undo\nROLLBACK;', /ROLLBACK/],
    ])('When db deploy applies a file with %s', (_, sql, keyword) => {
      const file = { name: '0001_tx.sql', sql, timestamp: 1 };

      it('then it rejects the file up front, naming the statement', async () => {
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [file],
          dialect: defaultSqliteDialect,
        });

        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error.message).toMatch(keyword);
        expect(result.error.message).toMatch(/runs each SQLite migration in its own transaction/);
      });

      it('then nothing of the file runs and it is not recorded', async () => {
        await migrateDeploy({ queryFn, migrationFiles: [file], dialect: defaultSqliteDialect });

        const { rows } = await queryFn(`SELECT "name" FROM sqlite_master WHERE "name" = 'a'`, []);
        expect(rows).toEqual([]);
        expect((await queryFn('SELECT "name" FROM "_vertz_migrations"', [])).rows).toEqual([]);
      });
    });

    describe('When db deploy applies a trigger whose body is BEGIN ... END', () => {
      it('then the file is applied', async () => {
        const sql =
          'CREATE TABLE "a" ("id" TEXT, "n" INTEGER);\n\n' +
          'CREATE TABLE "log" ("msg" TEXT);\n\n' +
          'CREATE TRIGGER "a_ins" AFTER INSERT ON "a" FOR EACH ROW BEGIN\n' +
          '  INSERT INTO "log" VALUES (CASE WHEN NEW."n" > 0 THEN \'begin;\' ELSE \'end\' END);\n' +
          'END;\n\n' +
          '/* COMMIT; */ INSERT INTO "a" VALUES (\'x\', 1);';
        const result = await migrateDeploy({
          queryFn,
          migrationFiles: [{ name: '0001_trigger.sql', sql, timestamp: 1 }],
          dialect: defaultSqliteDialect,
        });

        expect(result.ok && result.data.applied).toEqual(['0001_trigger.sql']);
        expect((await queryFn('SELECT "msg" FROM "log"', [])).rows).toEqual([{ msg: 'begin;' }]);
      });
    });
  });

  describe('Given a migration whose SQL fails against the database', () => {
    describe('When db migrate runs', () => {
      it('then it rejects with the failure and writes no migration file', async () => {
        // The previous snapshot claims tasks exists, but the database has no such table.
        const result = migrate(tasksV1(), tasksV2(), 'add-priority');

        await expect(result).rejects.toThrow(
          /0001_add-priority\.sql was not applied.*no such table/s,
        );
        expect([...files.keys()]).toEqual([]);
      });
    });
  });
});
