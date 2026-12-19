import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import type { MigrationQueryFn, SchemaSnapshot } from '../../migration';
import type { DiffChange } from '../../migration/differ';
import { d } from '../../d';
import { createSnapshot } from '../../migration';
import { defaultPostgresDialect } from '../../dialect';
import { generateMigrationName, migrateDev } from '../migrate-dev';
import { push } from '../push';
import { migrateStatus } from '../status';

describe('migrateDev', () => {
  let db: PGlite;
  let queryFn: MigrationQueryFn;

  const emptySnapshot: SchemaSnapshot = {
    version: 1,
    tables: {},
    enums: {},
  };

  const snapshotWithUsers: SchemaSnapshot = {
    version: 1,
    tables: {
      users: {
        columns: {
          id: { type: 'serial', nullable: false, primary: true, unique: false },
          name: { type: 'text', nullable: false, primary: false, unique: false },
        },
        indexes: [],
        foreignKeys: [],
        _metadata: {},
      },
    },
    enums: {},
  };

  beforeEach(async () => {
    db = new PGlite();
    queryFn = async (sql: string, params: readonly unknown[]) => {
      const result = await db.query(sql, params as unknown[]);
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.rows.length };
    };
  });

  afterEach(async () => {
    await db.close();
  });

  it('returns the current snapshot in the result after apply', async () => {
    const writtenFiles: Array<{ path: string; content: string }> = [];

    const result = await migrateDev({
      queryFn,
      currentSnapshot: snapshotWithUsers,
      previousSnapshot: emptySnapshot,
      migrationName: 'add_users',
      existingFiles: [],
      migrationsDir: '/tmp/migrations',
      writeFile: async (path, content) => {
        writtenFiles.push({ path, content });
      },
      dryRun: false,
    });

    expect(result.snapshot).toBeDefined();
    expect(result.snapshot).toEqual(snapshotWithUsers);
    expect(result.dryRun).toBe(false);
  });

  it('returns the current snapshot in dry-run mode', async () => {
    const result = await migrateDev({
      queryFn,
      currentSnapshot: snapshotWithUsers,
      previousSnapshot: emptySnapshot,
      migrationName: 'add_users',
      existingFiles: [],
      migrationsDir: '/tmp/migrations',
      writeFile: async () => {},
      dryRun: true,
    });

    expect(result.snapshot).toBeDefined();
    expect(result.snapshot).toEqual(snapshotWithUsers);
    expect(result.dryRun).toBe(true);
  });

  it('dry-run does not write files or execute SQL', async () => {
    const writtenFiles: Array<{ path: string; content: string }> = [];
    const executedSql: string[] = [];

    const trackingQueryFn: MigrationQueryFn = async (sql: string, params: readonly unknown[]) => {
      executedSql.push(sql);
      const result = await db.query(sql, params as unknown[]);
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.rows.length };
    };

    const result = await migrateDev({
      queryFn: trackingQueryFn,
      currentSnapshot: snapshotWithUsers,
      previousSnapshot: emptySnapshot,
      migrationName: 'add_users',
      existingFiles: [],
      migrationsDir: '/tmp/migrations',
      writeFile: async (path, content) => {
        writtenFiles.push({ path, content });
      },
      dryRun: true,
    });

    // Should return SQL content
    expect(result.sql).toBeDefined();
    expect(result.sql.length).toBeGreaterThan(0);
    expect(result.dryRun).toBe(true);

    // No files should have been written
    expect(writtenFiles).toHaveLength(0);

    // No SQL should have been executed (dry-run bypasses runner.apply entirely)
    expect(executedSql).toHaveLength(0);
  });

  it('dry-run returns the migration filename that would be generated', async () => {
    const result = await migrateDev({
      queryFn,
      currentSnapshot: snapshotWithUsers,
      previousSnapshot: emptySnapshot,
      migrationName: 'add_users',
      existingFiles: ['0001_init.sql'],
      migrationsDir: '/tmp/migrations',
      writeFile: async () => {},
      dryRun: true,
    });

    expect(result.migrationFile).toMatch(/^0002_add_users\.sql$/);
    expect(result.appliedAt).toBeUndefined();
  });

  describe('auto-naming', () => {
    it('generates name add-users-table when diff has single table_added', async () => {
      const result = await migrateDev({
        queryFn,
        currentSnapshot: snapshotWithUsers,
        previousSnapshot: emptySnapshot,
        existingFiles: [],
        migrationsDir: '/tmp/migrations',
        writeFile: async () => {},
        dryRun: true,
      });

      expect(result.migrationFile).toBe('0001_add-users-table.sql');
    });

    it('generates name add-role-to-users when diff has single column_added', async () => {
      const snapshotWithRole: SchemaSnapshot = {
        version: 1,
        tables: {
          users: {
            columns: {
              id: { type: 'serial', nullable: false, primary: true, unique: false },
              name: { type: 'text', nullable: false, primary: false, unique: false },
              role: { type: 'text', nullable: false, primary: false, unique: false },
            },
            indexes: [],
            foreignKeys: [],
            _metadata: {},
          },
        },
        enums: {},
      };

      const result = await migrateDev({
        queryFn,
        currentSnapshot: snapshotWithRole,
        previousSnapshot: snapshotWithUsers,
        existingFiles: [],
        migrationsDir: '/tmp/migrations',
        writeFile: async () => {},
        dryRun: true,
      });

      expect(result.migrationFile).toBe('0001_add-role-to-users.sql');
    });

    it('generates name drop-sessions-table when diff has single table_removed', async () => {
      const snapshotWithSessions: SchemaSnapshot = {
        version: 1,
        tables: {
          sessions: {
            columns: {
              id: { type: 'serial', nullable: false, primary: true, unique: false },
              token: { type: 'text', nullable: false, primary: false, unique: true },
            },
            indexes: [],
            foreignKeys: [],
            _metadata: {},
          },
        },
        enums: {},
      };

      const result = await migrateDev({
        queryFn,
        currentSnapshot: emptySnapshot,
        previousSnapshot: snapshotWithSessions,
        existingFiles: [],
        migrationsDir: '/tmp/migrations',
        writeFile: async () => {},
        dryRun: true,
      });

      expect(result.migrationFile).toBe('0001_drop-sessions-table.sql');
    });

    it('generates name update-schema for multiple unrelated changes', async () => {
      const before: SchemaSnapshot = {
        version: 1,
        tables: {
          users: {
            columns: {
              id: { type: 'serial', nullable: false, primary: true, unique: false },
            },
            indexes: [],
            foreignKeys: [],
            _metadata: {},
          },
        },
        enums: {},
      };

      const after: SchemaSnapshot = {
        version: 1,
        tables: {
          users: {
            columns: {
              id: { type: 'serial', nullable: false, primary: true, unique: false },
              email: { type: 'text', nullable: false, primary: false, unique: false },
            },
            indexes: [],
            foreignKeys: [],
            _metadata: {},
          },
          posts: {
            columns: {
              id: { type: 'serial', nullable: false, primary: true, unique: false },
            },
            indexes: [],
            foreignKeys: [],
            _metadata: {},
          },
        },
        enums: {},
      };

      const result = await migrateDev({
        queryFn,
        currentSnapshot: after,
        previousSnapshot: before,
        existingFiles: [],
        migrationsDir: '/tmp/migrations',
        writeFile: async () => {},
        dryRun: true,
      });

      expect(result.migrationFile).toBe('0001_update-schema.sql');
    });

    it('uses provided name when migrationName is specified', async () => {
      const result = await migrateDev({
        queryFn,
        currentSnapshot: snapshotWithUsers,
        previousSnapshot: emptySnapshot,
        migrationName: 'custom_name',
        existingFiles: [],
        migrationsDir: '/tmp/migrations',
        writeFile: async () => {},
        dryRun: true,
      });

      expect(result.migrationFile).toBe('0001_custom_name.sql');
    });
  });

  describe('journal integration', () => {
    it('writes journal entry after generating migration', async () => {
      const writtenFiles: Array<{ path: string; content: string }> = [];

      await migrateDev({
        queryFn,
        currentSnapshot: snapshotWithUsers,
        previousSnapshot: emptySnapshot,
        migrationName: 'add_users',
        existingFiles: [],
        migrationsDir: '/tmp/migrations',
        writeFile: async (path, content) => {
          writtenFiles.push({ path, content });
        },
        dryRun: false,
      });

      const journalWrite = writtenFiles.find((f) => f.path.endsWith('_journal.json'));
      expect(journalWrite).toBeDefined();

      const journal = JSON.parse(journalWrite!.content);
      expect(journal.version).toBe(1);
      expect(journal.migrations).toHaveLength(1);
      expect(journal.migrations[0].name).toBe('0001_add_users.sql');
    });

    it('journal entry has correct name, checksum, and createdAt', async () => {
      const writtenFiles: Array<{ path: string; content: string }> = [];

      await migrateDev({
        queryFn,
        currentSnapshot: snapshotWithUsers,
        previousSnapshot: emptySnapshot,
        migrationName: 'add_users',
        existingFiles: [],
        migrationsDir: '/tmp/migrations',
        writeFile: async (path, content) => {
          writtenFiles.push({ path, content });
        },
        dryRun: false,
      });

      const journalWrite = writtenFiles.find((f) => f.path.endsWith('_journal.json'));
      expect(journalWrite).toBeDefined();

      const journal = JSON.parse(journalWrite!.content);
      const entry = journal.migrations[0];

      expect(entry.name).toBe('0001_add_users.sql');
      expect(entry.description).toBe('add_users');
      expect(typeof entry.checksum).toBe('string');
      expect(entry.checksum.length).toBeGreaterThan(0);
      expect(typeof entry.createdAt).toBe('string');
      // Validate ISO date format
      expect(new Date(entry.createdAt).toISOString()).toBe(entry.createdAt);
    });
  });

  describe('snapshot updating', () => {
    it('writes snapshot after generating migration', async () => {
      const writtenFiles: Array<{ path: string; content: string }> = [];

      await migrateDev({
        queryFn,
        currentSnapshot: snapshotWithUsers,
        previousSnapshot: emptySnapshot,
        migrationName: 'add_users',
        existingFiles: [],
        migrationsDir: '/tmp/migrations',
        writeFile: async (path, content) => {
          writtenFiles.push({ path, content });
        },
        dryRun: false,
      });

      const snapshotWrite = writtenFiles.find((f) => f.path.endsWith('_snapshot.json'));
      expect(snapshotWrite).toBeDefined();
      expect(snapshotWrite!.path).toBe('/tmp/migrations/_snapshot.json');

      const snapshot = JSON.parse(snapshotWrite!.content);
      expect(snapshot).toEqual(snapshotWithUsers);
    });

    it('dry-run does NOT write journal or snapshot', async () => {
      const writtenFiles: Array<{ path: string; content: string }> = [];

      await migrateDev({
        queryFn,
        currentSnapshot: snapshotWithUsers,
        previousSnapshot: emptySnapshot,
        migrationName: 'add_users',
        existingFiles: [],
        migrationsDir: '/tmp/migrations',
        writeFile: async (path, content) => {
          writtenFiles.push({ path, content });
        },
        dryRun: true,
      });

      const journalWrite = writtenFiles.find((f) => f.path.endsWith('_journal.json'));
      const snapshotWrite = writtenFiles.find((f) => f.path.endsWith('_snapshot.json'));
      expect(journalWrite).toBeUndefined();
      expect(snapshotWrite).toBeUndefined();
    });
  });

  describe('collision detection', () => {
    it('detects collisions between journal entries and existing files', async () => {
      const writtenFiles: Array<{ path: string; content: string }> = [];

      // Scenario: Our journal has 0002_add_users.sql but after git pull,
      // another dev also has a 0002_add_posts.sql. detectCollisions should
      // find this conflict and the result should include collision info.
      const journalWithConflict = JSON.stringify({
        version: 1,
        migrations: [
          {
            name: '0001_init.sql',
            description: 'init',
            createdAt: '2025-01-01T00:00:00.000Z',
            checksum: 'abc123',
          },
          {
            name: '0002_add_users.sql',
            description: 'add_users',
            createdAt: '2025-01-02T00:00:00.000Z',
            checksum: 'def456',
          },
        ],
      });

      const result = await migrateDev({
        queryFn,
        currentSnapshot: snapshotWithUsers,
        previousSnapshot: emptySnapshot,
        migrationName: 'add_sessions',
        // Another dev has 0002_add_posts.sql which conflicts with our journal's 0002_add_users.sql
        existingFiles: ['0001_init.sql', '0002_add_posts.sql'],
        migrationsDir: '/tmp/migrations',
        writeFile: async (path, content) => {
          writtenFiles.push({ path, content });
        },
        readFile: async () => journalWithConflict,
        dryRun: false,
      });

      // The new migration should be 0003 (next after 0002)
      expect(result.migrationFile).toBe('0003_add_sessions.sql');
      // Collisions should be reported
      expect(result.collisions).toBeDefined();
      expect(result.collisions).toHaveLength(1);
      expect(result.collisions![0]!.sequenceNumber).toBe(2);
    });
  });

  describe('rename suggestions', () => {
    it('returns rename suggestions when a column rename is detected', async () => {
      const previousSnapshot: SchemaSnapshot = {
        version: 1,
        tables: {
          users: {
            columns: {
              id: { type: 'serial', nullable: false, primary: true, unique: false },
              name: { type: 'text', nullable: false, primary: false, unique: false },
            },
            indexes: [],
            foreignKeys: [],
            _metadata: {},
          },
        },
        enums: {},
      };

      const currentSnapshot: SchemaSnapshot = {
        version: 1,
        tables: {
          users: {
            columns: {
              id: { type: 'serial', nullable: false, primary: true, unique: false },
              fullName: { type: 'text', nullable: false, primary: false, unique: false },
            },
            indexes: [],
            foreignKeys: [],
            _metadata: {},
          },
        },
        enums: {},
      };

      const result = await migrateDev({
        queryFn,
        currentSnapshot,
        previousSnapshot,
        existingFiles: [],
        migrationsDir: '/tmp/migrations',
        writeFile: async () => {},
        dryRun: true,
      });

      expect(result.renames).toBeDefined();
      expect(result.renames!.length).toBeGreaterThan(0);
      expect(result.renames![0]!.oldColumn).toBe('name');
      expect(result.renames![0]!.newColumn).toBe('fullName');
      expect(result.renames![0]!.table).toBe('users');
      expect(typeof result.renames![0]!.confidence).toBe('number');
    });
  });

  describe('readFile fallback', () => {
    it('uses createJournal fallback when readFile throws', async () => {
      const writtenFiles: Array<{ path: string; content: string }> = [];

      const result = await migrateDev({
        queryFn,
        currentSnapshot: snapshotWithUsers,
        previousSnapshot: emptySnapshot,
        migrationName: 'add_users',
        existingFiles: [],
        migrationsDir: '/tmp/migrations',
        writeFile: async (path, content) => {
          writtenFiles.push({ path, content });
        },
        readFile: async () => {
          throw new Error('ENOENT: file not found');
        },
        dryRun: false,
      });

      expect(result.migrationFile).toBe('0001_add_users.sql');
      const journalWrite = writtenFiles.find((f) => f.path.endsWith('_journal.json'));
      expect(journalWrite).toBeDefined();
      const journal = JSON.parse(journalWrite!.content);
      expect(journal.version).toBe(1);
      expect(journal.migrations).toHaveLength(1);
    });
  });
});

describe('Feature: vertz db migrate after the dev sync on Postgres', () => {
  let pg: PGlite;
  let queryFn: MigrationQueryFn;
  let files: Map<string, string>;

  const v1 = createSnapshot([d.table('tasks', { id: d.uuid().primary(), title: d.text() })]);
  const v2 = createSnapshot([
    d.table('tasks', {
      id: d.uuid().primary(),
      title: d.text(),
      priority: d.integer().default(0),
      status: d.enum('taskStatus', ['open', 'done']).default('open'),
    }),
  ]);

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
      dryRun: false,
    });
  }

  beforeEach(async () => {
    pg = new PGlite();
    files = new Map();
    queryFn = async (sql, params) => {
      if (params.length === 0) {
        const results = await pg.exec(sql);
        const rows = (results.at(-1)?.rows ?? []) as Record<string, unknown>[];
        return { rows, rowCount: rows.length };
      }
      const result = await pg.query(sql, [...params]);
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.rows.length };
    };
  });

  afterEach(async () => {
    await pg.close();
  });

  describe('Given db push already added the new columns and the enum type', () => {
    it('then db migrate records the migration and status has nothing pending', async () => {
      await migrate(emptySnapshotFor(), v1, 'init');
      await push({ queryFn, currentSnapshot: v2, previousSnapshot: v1 });

      await migrate(v1, v2, 'add-priority');

      const { rows } = await queryFn('SELECT "name" FROM "_vertz_migrations" ORDER BY "id"', []);
      expect(rows).toEqual([{ name: '0001_init.sql' }, { name: '0002_add-priority.sql' }]);
      const status = await migrateStatus({
        queryFn,
        migrationFiles: [...files.entries()]
          .filter(([name]) => name.endsWith('.sql'))
          .map(([name, sql]) => ({ name, sql, timestamp: Number.parseInt(name, 10) })),
      });
      expect(status.ok && status.data.pending).toEqual([]);
    });
  });

  describe('Given db push already added a table, an index and an enum value', () => {
    it('then db migrate runs none of those statements again and records the file', async () => {
      const before = createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          title: d.text(),
          status: d.enum('taskStatus', ['open']).default('open'),
        }),
      ]);
      const after = createSnapshot([
        d.table(
          'tasks',
          {
            id: d.uuid().primary(),
            title: d.text(),
            status: d.enum('taskStatus', ['open', 'done']).default('open'),
          },
          { indexes: [d.index('title')] },
        ),
        d.table(
          'labels',
          { id: d.uuid().primary(), name: d.text() },
          { indexes: [d.index('name')] },
        ),
      ]);
      await migrate(emptySnapshotFor(), before, 'init');
      await push({ queryFn, currentSnapshot: after, previousSnapshot: before });
      const run = queryFn;
      const executed: string[] = [];
      queryFn = async (sql, params) => {
        executed.push(sql);
        return run(sql, params);
      };

      await migrate(before, after, 'more');

      const file = files.get('0002_more.sql') ?? '';
      expect(file).toContain(`ADD VALUE IF NOT EXISTS 'done'`);
      expect(file).toContain('CREATE TABLE "labels"');
      expect(file).toContain('CREATE INDEX "idx_tasks_title"');
      expect(
        executed.filter((sql) => /CREATE|ALTER/.test(sql) && !sql.includes('_vertz_migrations')),
      ).toEqual([]);
      const { rows } = await run('SELECT "name" FROM "_vertz_migrations" ORDER BY "id"', []);
      expect(rows).toEqual([{ name: '0001_init.sql' }, { name: '0002_more.sql' }]);
    });
  });

  describe('Given a new enum value used as the default of a new column', () => {
    const before = createSnapshot([
      d.table('tasks', {
        id: d.uuid().primary(),
        status: d.enum('taskStatus', ['open', 'done']).default('open'),
      }),
    ]);
    const after = createSnapshot([
      d.table('tasks', {
        id: d.uuid().primary(),
        status: d.enum('taskStatus', ['open', 'done', 'archived']).default('open'),
        previousStatus: d.enum('taskStatus', ['open', 'done', 'archived']).default('archived'),
      }),
    ]);

    it('then db migrate applies it in one go', async () => {
      await migrate(emptySnapshotFor(), before, 'init');
      await queryFn(`INSERT INTO "tasks" ("id") VALUES (gen_random_uuid())`, []);

      await migrate(before, after, 'archived');

      const { rows } = await queryFn('SELECT "previous_status" FROM "tasks"', []);
      expect(rows).toEqual([{ previous_status: 'archived' }]);
    });

    it('then db push (the dev sync) applies it in one go', async () => {
      await migrate(emptySnapshotFor(), before, 'init');

      await push({ queryFn, currentSnapshot: after, previousSnapshot: before });

      await queryFn(`INSERT INTO "tasks" ("id") VALUES (gen_random_uuid())`, []);
      const { rows } = await queryFn('SELECT "previous_status" FROM "tasks"', []);
      expect(rows).toEqual([{ previous_status: 'archived' }]);
    });
  });

  describe('Given a rename of title to heading in the schema', () => {
    const renamed = createSnapshot([
      d.table('tasks', {
        id: d.uuid().primary(),
        heading: d.text(),
        priority: d.integer().default(0),
      }),
    ]);
    const executed: string[] = [];

    beforeEach(async () => {
      await migrate(emptySnapshotFor(), v1, 'init');
      await queryFn(
        `INSERT INTO "tasks" ("id", "title") VALUES (gen_random_uuid(), 'keep me')`,
        [],
      );
      const run = queryFn;
      executed.length = 0;
      queryFn = async (sql, params) => {
        executed.push(sql);
        return run(sql, params);
      };
    });

    describe('When the dev sync added priority, then db migrate runs', () => {
      it('then only the statements of the file that the database lacks run, and the data is renamed', async () => {
        await push({
          queryFn,
          currentSnapshot: createSnapshot([
            d.table('tasks', {
              id: d.uuid().primary(),
              title: d.text(),
              priority: d.integer().default(0),
            }),
          ]),
          previousSnapshot: v1,
        });
        executed.length = 0;

        await migrate(v1, renamed, 'rename');

        const file = files.get('0002_rename.sql') ?? '';
        expect(file).toContain('ADD COLUMN "priority"');
        expect(file).toContain('RENAME COLUMN "title" TO "heading"');
        expect(executed.filter((sql) => /ALTER TABLE|DROP/.test(sql))).toEqual([
          'ALTER TABLE "tasks" RENAME COLUMN "title" TO "heading";',
        ]);
        const { rows } = await queryFn('SELECT "heading" FROM "tasks"', []);
        expect(rows).toEqual([{ heading: 'keep me' }]);
      });
    });

    describe('When the development database already has heading next to title', () => {
      it('then db migrate refuses, names both columns, runs nothing and writes no file', async () => {
        await queryFn('ALTER TABLE "tasks" ADD COLUMN "heading" text', []);
        executed.length = 0;

        await expect(migrate(v1, renamed, 'rename')).rejects.toThrow(
          /tasks\.heading already exists.*tasks\.title/s,
        );

        expect(executed.filter((sql) => /ALTER TABLE|DROP/.test(sql))).toEqual([]);
        expect([...files.keys()].filter((f) => f.endsWith('.sql'))).toEqual(['0001_init.sql']);
        const { rows } = await queryFn('SELECT "title", "heading" FROM "tasks"', []);
        expect(rows).toEqual([{ title: 'keep me', heading: null }]);
      });
    });

    describe('When the development database already renamed title to heading', () => {
      it('then db migrate treats the rename as applied, keeps the data and records the file', async () => {
        await queryFn('ALTER TABLE "tasks" RENAME COLUMN "title" TO "heading"', []);
        executed.length = 0;

        await migrate(v1, renamed, 'rename');

        expect(files.get('0002_rename.sql')).toContain('RENAME COLUMN "title" TO "heading"');
        expect(executed.filter((sql) => /RENAME|DROP/.test(sql))).toEqual([]);
        const { rows } = await queryFn('SELECT "heading", "priority" FROM "tasks"', []);
        expect(rows).toEqual([{ heading: 'keep me', priority: 0 }]);
        const { rows: history } = await queryFn(
          'SELECT "name" FROM "_vertz_migrations" ORDER BY "id"',
          [],
        );
        expect(history).toEqual([{ name: '0001_init.sql' }, { name: '0002_rename.sql' }]);
      });
    });
  });

  describe('Given db push created the notes table and it has a row', () => {
    const notesV1 = createSnapshot([d.table('notes', { id: d.uuid().primary(), title: d.text() })]);

    beforeEach(async () => {
      await push({ queryFn, currentSnapshot: notesV1, previousSnapshot: emptySnapshotFor() });
      await queryFn(`INSERT INTO "notes" ("id", "title") VALUES (gen_random_uuid(), 'n')`, []);
    });

    describe('When the schema adds a NOT NULL column without a default and db migrate runs', () => {
      const notesV2 = createSnapshot([
        d.table('notes', { id: d.uuid().primary(), title: d.text(), owner: d.text() }),
      ]);

      it('then it fails with the database error, records nothing and writes no file', async () => {
        await expect(migrate(emptySnapshotFor(), notesV2, 'notes')).rejects.toThrow(
          /0001_notes\.sql was not applied: column "owner" of relation "notes" contains null values/,
        );

        expect([...files.keys()]).toEqual([]);
        const { rows } = await queryFn('SELECT count(*)::int AS n FROM "_vertz_migrations"', []);
        expect(rows).toEqual([{ n: 0 }]);
      });
    });

    describe('When the schema adds a column with a default and db migrate runs', () => {
      const notesV2 = createSnapshot([
        d.table('notes', {
          id: d.uuid().primary(),
          title: d.text(),
          priority: d.integer().default(0),
        }),
      ]);

      it('then it adds the column, records the migration and status shows no drift', async () => {
        await migrate(emptySnapshotFor(), notesV2, 'notes');

        const { rows } = await queryFn('SELECT "priority" FROM "notes"', []);
        expect(rows).toEqual([{ priority: 0 }]);
        const status = await migrateStatus({
          queryFn,
          migrationFiles: [...files.entries()]
            .filter(([name]) => name.endsWith('.sql'))
            .map(([name, sql]) => ({ name, sql, timestamp: Number.parseInt(name, 10) })),
          savedSnapshot: notesV2,
          dialect: defaultPostgresDialect,
        });
        expect(status.ok && status.data.pending).toEqual([]);
        expect(status.ok && status.data.drift).toEqual([]);
      });
    });
  });

  describe('Given db push added priority as a nullable integer', () => {
    const withPriority = createSnapshot([
      d.table('tasks', {
        id: d.uuid().primary(),
        title: d.text(),
        priority: d.integer().nullable(),
      }),
    ]);

    beforeEach(async () => {
      await migrate(emptySnapshotFor(), v1, 'init');
      await push({ queryFn, currentSnapshot: withPriority, previousSnapshot: v1 });
    });

    describe('When the schema changes it to text with a default and db migrate runs', () => {
      const changed = createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          title: d.text(),
          priority: d.text().default('low'),
        }),
      ]);

      it('then it refuses before recording, naming the differences', async () => {
        await expect(migrate(v1, changed, 'priority')).rejects.toThrow(
          /tasks\.priority: type integer, the file creates text; allows NULL.*no default/,
        );

        expect([...files.keys()].filter((f) => f.endsWith('.sql'))).toEqual(['0001_init.sql']);
        const { rows } = await queryFn('SELECT "name" FROM "_vertz_migrations"', []);
        expect(rows).toEqual([{ name: '0001_init.sql' }]);
      });
    });

    describe('When the schema gives it a different default and db migrate runs', () => {
      const changed = createSnapshot([
        d.table('tasks', {
          id: d.uuid().primary(),
          title: d.text(),
          priority: d.integer().nullable().default(3),
        }),
      ]);

      it('then it records the migration and warns, naming both defaults', async () => {
        await queryFn('ALTER TABLE "tasks" ALTER COLUMN "priority" SET DEFAULT 1', []);

        const result = await migrate(v1, changed, 'priority');

        expect(result.warnings).toEqual([
          'tasks.priority: DEFAULT 1, the file sets DEFAULT 3. The development database keeps ' +
            'its default; `vertz db reset` rebuilds it from the migration files.',
        ]);
        const { rows } = await queryFn('SELECT "name" FROM "_vertz_migrations" ORDER BY "id"', []);
        expect(rows).toEqual([{ name: '0001_init.sql' }, { name: '0002_priority.sql' }]);
      });
    });
  });

  describe('Given db push created a table with literal defaults Postgres spells its own way', () => {
    const events = createSnapshot([
      d.table('events', {
        id: d.uuid().primary(),
        at: d.time().default('12:00'),
        day: d.date().default('2024-1-5'),
        ref: d.uuid().default('A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11'),
        label: d.text().default('x'),
      }),
    ]);

    beforeEach(async () => {
      await push({ queryFn, currentSnapshot: events, previousSnapshot: emptySnapshotFor() });
    });

    describe('When db migrate creates the same table', () => {
      it('then it records the migration without a warning', async () => {
        const result = await migrate(emptySnapshotFor(), events, 'events');

        expect(result.warnings).toBeUndefined();
        const { rows } = await queryFn('SELECT "name" FROM "_vertz_migrations"', []);
        expect(rows).toEqual([{ name: '0001_events.sql' }]);
      });
    });

    describe('When the file makes the time column NOT NULL', () => {
      it('then it refuses, naming only the nullability', async () => {
        await queryFn('ALTER TABLE "events" ALTER COLUMN "at" DROP NOT NULL', []);

        await expect(migrate(emptySnapshotFor(), events, 'events')).rejects.toThrow(
          /- events\.at: allows NULL, the file makes it NOT NULL\n/,
        );
      });
    });
  });

  describe('Given the development database has a non-unique index named like a new unique one', () => {
    it('then db migrate refuses, naming the index', async () => {
      await migrate(emptySnapshotFor(), v1, 'init');
      await queryFn('CREATE INDEX "idx_tasks_title" ON "tasks" ("title")', []);
      const withIndex = createSnapshot([
        d.table(
          'tasks',
          { id: d.uuid().primary(), title: d.text() },
          { indexes: [d.index('title', { unique: true })] },
        ),
      ]);

      await expect(migrate(v1, withIndex, 'unique-title')).rejects.toThrow(
        /index idx_tasks_title on tasks: not unique, the file makes it unique/,
      );
    });
  });

  describe('Given the statements fail against the database', () => {
    it('then db migrate rejects, records nothing and writes no file', async () => {
      // The previous snapshot claims tasks exists; the database has no such table.
      await expect(migrate(v1, v2, 'add-priority')).rejects.toThrow(
        /0001_add-priority\.sql was not applied: relation "tasks" does not exist/,
      );
      expect([...files.keys()]).toEqual([]);
    });
  });
});

function emptySnapshotFor(): SchemaSnapshot {
  return { version: 1, tables: {}, enums: {} };
}

describe('generateMigrationName', () => {
  it('returns empty-migration for no changes', () => {
    expect(generateMigrationName([])).toBe('empty-migration');
  });

  it('generates name for column_altered', () => {
    const changes: DiffChange[] = [{ type: 'column_altered', table: 'users', column: 'age' }];
    expect(generateMigrationName(changes)).toBe('alter-age-in-users');
  });

  it('generates name for column_renamed', () => {
    const changes: DiffChange[] = [
      { type: 'column_renamed', table: 'users', oldColumn: 'name', newColumn: 'fullName' },
    ];
    expect(generateMigrationName(changes)).toBe('rename-name-to-full-name-in-users');
  });

  it('generates name for index_added', () => {
    const changes: DiffChange[] = [{ type: 'index_added', table: 'users', columns: ['email'] }];
    expect(generateMigrationName(changes)).toBe('add-index-to-users');
  });

  it('generates name for index_removed', () => {
    const changes: DiffChange[] = [{ type: 'index_removed', table: 'users', columns: ['email'] }];
    expect(generateMigrationName(changes)).toBe('drop-index-from-users');
  });

  it('generates name for enum_added', () => {
    const changes: DiffChange[] = [{ type: 'enum_added', enumName: 'userRole' }];
    expect(generateMigrationName(changes)).toBe('add-user-role-enum');
  });

  it('generates name for enum_removed', () => {
    const changes: DiffChange[] = [{ type: 'enum_removed', enumName: 'userRole' }];
    expect(generateMigrationName(changes)).toBe('drop-user-role-enum');
  });

  it('generates name for enum_altered', () => {
    const changes: DiffChange[] = [
      { type: 'enum_altered', enumName: 'userRole', addedValues: ['viewer'] },
    ];
    expect(generateMigrationName(changes)).toBe('alter-user-role-enum');
  });

  it('generates name for column_removed', () => {
    const changes: DiffChange[] = [{ type: 'column_removed', table: 'users', column: 'email' }];
    expect(generateMigrationName(changes)).toBe('drop-email-from-users');
  });

  it('generates name for multiple column_added on same table', () => {
    const changes: DiffChange[] = [
      { type: 'column_added', table: 'users', column: 'email' },
      { type: 'column_added', table: 'users', column: 'name' },
    ];
    expect(generateMigrationName(changes)).toBe('add-columns-to-users');
  });

  it('generates name for multiple column_removed on same table', () => {
    const changes: DiffChange[] = [
      { type: 'column_removed', table: 'users', column: 'email' },
      { type: 'column_removed', table: 'users', column: 'name' },
    ];
    expect(generateMigrationName(changes)).toBe('drop-columns-from-users');
  });

  it('generates update-table name for multiple same-type changes on same table', () => {
    const changes: DiffChange[] = [
      { type: 'column_altered', table: 'users', column: 'email' },
      { type: 'column_altered', table: 'users', column: 'name' },
    ];
    expect(generateMigrationName(changes)).toBe('update-users');
  });
});
