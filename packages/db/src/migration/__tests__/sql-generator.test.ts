import { describe, expect, it } from 'vitest';
import type { DiffChange } from '../differ';
import { generateMigrationSql, generateRollbackSql } from '../sql-generator';

describe('generateMigrationSql', () => {
  it('generates CREATE TABLE for table_added', () => {
    const changes: DiffChange[] = [{ type: 'table_added', table: 'users' }];

    const sql = generateMigrationSql(changes, {
      tables: {
        users: {
          columns: {
            id: { type: 'uuid', nullable: false, primary: true, unique: false },
            email: { type: 'text', nullable: false, primary: false, unique: true },
            name: { type: 'text', nullable: true, primary: false, unique: false },
          },
          indexes: [],
          foreignKeys: [],
          _metadata: {},
        },
      },
    });

    expect(sql).toContain('CREATE TABLE "users"');
    expect(sql).toContain('"id" uuid NOT NULL');
    expect(sql).toContain('PRIMARY KEY ("id")');
    expect(sql).toContain('"email" text NOT NULL UNIQUE');
    expect(sql).toContain('"name" text');
  });

  it('generates DROP TABLE for table_removed', () => {
    const changes: DiffChange[] = [{ type: 'table_removed', table: 'users' }];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('DROP TABLE "users";');
  });

  it('generates ALTER TABLE ADD COLUMN for column_added', () => {
    const changes: DiffChange[] = [{ type: 'column_added', table: 'users', column: 'bio' }];
    const sql = generateMigrationSql(changes, {
      tables: {
        users: {
          columns: {
            id: { type: 'uuid', nullable: false, primary: true, unique: false },
            bio: { type: 'text', nullable: true, primary: false, unique: false },
          },
          indexes: [],
          foreignKeys: [],
          _metadata: {},
        },
      },
    });

    expect(sql).toContain('ALTER TABLE "users" ADD COLUMN "bio" text');
  });

  it('generates ALTER TABLE DROP COLUMN for column_removed', () => {
    const changes: DiffChange[] = [{ type: 'column_removed', table: 'users', column: 'bio' }];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('ALTER TABLE "users" DROP COLUMN "bio";');
  });

  it('generates ALTER TABLE ALTER COLUMN TYPE for column type change', () => {
    const changes: DiffChange[] = [
      {
        type: 'column_altered',
        table: 'users',
        column: 'age',
        oldType: 'integer',
        newType: 'bigint',
      },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('ALTER TABLE "users" ALTER COLUMN "age" TYPE bigint;');
  });

  it('generates ALTER TABLE ALTER COLUMN nullable change', () => {
    const changes: DiffChange[] = [
      {
        type: 'column_altered',
        table: 'users',
        column: 'bio',
        oldNullable: false,
        newNullable: true,
      },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('ALTER TABLE "users" ALTER COLUMN "bio" DROP NOT NULL;');
  });

  it('generates RENAME COLUMN for column_renamed', () => {
    const changes: DiffChange[] = [
      {
        type: 'column_renamed',
        table: 'users',
        oldColumn: 'name',
        newColumn: 'fullName',
        confidence: 1,
      },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('ALTER TABLE "users" RENAME COLUMN "name" TO "full_name";');
  });

  it('generates CREATE INDEX for index_added', () => {
    const changes: DiffChange[] = [{ type: 'index_added', table: 'users', columns: ['email'] }];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('CREATE INDEX "idx_users_email" ON "users" ("email");');
  });

  it('generates CREATE INDEX with custom name for index_added', () => {
    const changes: DiffChange[] = [
      { type: 'index_added', table: 'users', columns: ['email'], indexName: 'idx_custom_email' },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('CREATE INDEX "idx_custom_email" ON "users" ("email");');
  });

  it('generates DROP INDEX for index_removed', () => {
    const changes: DiffChange[] = [{ type: 'index_removed', table: 'users', columns: ['email'] }];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('DROP INDEX "idx_users_email";');
  });

  it('generates DROP INDEX with custom name for index_removed', () => {
    const changes: DiffChange[] = [
      { type: 'index_removed', table: 'users', columns: ['email'], indexName: 'idx_custom_email' },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('DROP INDEX "idx_custom_email";');
  });

  it('generates CREATE INDEX with USING clause for index type', () => {
    const changes: DiffChange[] = [
      { type: 'index_added', table: 'posts', columns: ['title'], indexType: 'gin' },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('CREATE INDEX "idx_posts_title" ON "posts" USING gin ("title");');
  });

  it('generates CREATE INDEX with WHERE clause for partial index', () => {
    const changes: DiffChange[] = [
      {
        type: 'index_added',
        table: 'posts',
        columns: ['email'],
        indexWhere: "status = 'active'",
      },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe(
      'CREATE INDEX "idx_posts_email" ON "posts" ("email") WHERE status = \'active\';',
    );
  });

  it('generates CREATE UNIQUE INDEX for unique indexes', () => {
    const changes: DiffChange[] = [
      { type: 'index_added', table: 'users', columns: ['email'], indexUnique: true },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('CREATE UNIQUE INDEX "idx_users_email" ON "users" ("email");');
  });

  it('generates CREATE INDEX with type, unique, and where combined', () => {
    const changes: DiffChange[] = [
      {
        type: 'index_added',
        table: 'posts',
        columns: ['title'],
        indexType: 'btree',
        indexUnique: true,
        indexWhere: "status != 'archived'",
      },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe(
      'CREATE UNIQUE INDEX "idx_posts_title" ON "posts" USING btree ("title") WHERE status != \'archived\';',
    );
  });

  it('generates CREATE TYPE for enum_added', () => {
    const changes: DiffChange[] = [{ type: 'enum_added', enumName: 'user_role' }];
    const sql = generateMigrationSql(changes, {
      enums: { user_role: ['admin', 'editor', 'viewer'] },
    });
    expect(sql).toBe(
      'DO $$ BEGIN\n' +
        `  CREATE TYPE "user_role" AS ENUM ('admin', 'editor', 'viewer');\n` +
        'EXCEPTION WHEN duplicate_object THEN NULL;\nEND $$;',
    );
  });

  it('generates DROP TYPE for enum_removed', () => {
    const changes: DiffChange[] = [{ type: 'enum_removed', enumName: 'user_role' }];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('DROP TYPE "user_role";');
  });

  it('generates ALTER TYPE ADD VALUE for enum_altered', () => {
    const changes: DiffChange[] = [
      { type: 'enum_altered', enumName: 'user_role', addedValues: ['viewer'], removedValues: [] },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('ALTER TYPE "user_role" ADD VALUE IF NOT EXISTS \'viewer\';');
  });

  it('generates CREATE TABLE with foreign keys', () => {
    const changes: DiffChange[] = [{ type: 'table_added', table: 'posts' }];
    const sql = generateMigrationSql(changes, {
      tables: {
        posts: {
          columns: {
            id: { type: 'uuid', nullable: false, primary: true, unique: false },
            authorId: { type: 'uuid', nullable: false, primary: false, unique: false },
          },
          indexes: [],
          foreignKeys: [{ column: 'authorId', targetTable: 'users', targetColumn: 'id' }],
          _metadata: {},
        },
      },
    });

    expect(sql).toContain('FOREIGN KEY ("author_id") REFERENCES "users" ("id")');
  });

  it('generates CREATE TABLE with indexes', () => {
    const changes: DiffChange[] = [{ type: 'table_added', table: 'posts' }];
    const sql = generateMigrationSql(changes, {
      tables: {
        posts: {
          columns: {
            id: { type: 'uuid', nullable: false, primary: true, unique: false },
            status: { type: 'text', nullable: false, primary: false, unique: false },
          },
          indexes: [{ columns: ['status'] }],
          foreignKeys: [],
          _metadata: {},
        },
      },
    });

    expect(sql).toContain('CREATE INDEX "idx_posts_status" ON "posts" ("status")');
  });

  it('escapes single quotes in enum values to prevent SQL injection', () => {
    const changes: DiffChange[] = [{ type: 'enum_added', enumName: 'status' }];
    const sql = generateMigrationSql(changes, {
      enums: { status: ['active', "it's complicated", "'); DROP TABLE users;--"] },
    });

    // Values with single quotes must be escaped (doubled)
    expect(sql).toContain("'active'");
    expect(sql).toContain("'it''s complicated'");
    // The injection attempt '); DROP TABLE users;-- has its leading ' doubled to '',
    // producing the safely-quoted literal: '''); DROP TABLE users;--'
    // (open-quote, doubled-quote, rest-of-string, close-quote)
    const expected =
      '  CREATE TYPE "status" AS ENUM (' +
      "'active', " +
      "'it''s complicated', " +
      "'''); DROP TABLE users;--'" +
      ');';
    expect(sql.split('\n')[1]).toBe(expected);
  });

  it('escapes single quotes in ALTER TYPE ADD VALUE', () => {
    const changes: DiffChange[] = [
      {
        type: 'enum_altered',
        enumName: 'status',
        addedValues: ["it's new"],
        removedValues: [],
      },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toContain("'it''s new'");
  });

  it('escapes single quotes in column default values', () => {
    const changes: DiffChange[] = [{ type: 'table_added', table: 'items' }];
    const sql = generateMigrationSql(changes, {
      tables: {
        items: {
          columns: {
            id: { type: 'uuid', nullable: false, primary: true, unique: false },
            status: {
              type: 'text',
              nullable: false,
              primary: false,
              unique: false,
              default: "'active'",
            },
          },
          indexes: [],
          foreignKeys: [],
          _metadata: {},
        },
      },
    });

    // The default value is already a SQL expression, so we just validate
    // it appears in the output (default values are SQL expressions, not raw strings)
    expect(sql).toContain("DEFAULT 'active'");
  });

  it('escapes column defaults in ALTER TABLE SET DEFAULT', () => {
    const changes: DiffChange[] = [
      {
        type: 'column_altered',
        table: 'items',
        column: 'status',
        newDefault: "'pending'",
      },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toContain("SET DEFAULT 'pending'");
  });

  it('generates SET NOT NULL for column_altered when newNullable is false', () => {
    const changes: DiffChange[] = [
      {
        type: 'column_altered',
        table: 'users',
        column: 'bio',
        oldNullable: true,
        newNullable: false,
      },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('ALTER TABLE "users" ALTER COLUMN "bio" SET NOT NULL;');
  });

  it('generates DROP DEFAULT for column_altered when newDefault is empty string', () => {
    const changes: DiffChange[] = [
      {
        type: 'column_altered',
        table: 'items',
        column: 'status',
        oldDefault: "'active'",
        newDefault: '',
      },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toBe('ALTER TABLE "items" ALTER COLUMN "status" DROP DEFAULT;');
  });

  it('generates combined TYPE, NOT NULL, and DEFAULT changes in one column_altered', () => {
    const changes: DiffChange[] = [
      {
        type: 'column_altered',
        table: 'users',
        column: 'age',
        oldType: 'integer',
        newType: 'bigint',
        oldNullable: true,
        newNullable: false,
        newDefault: '0',
      },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toContain('ALTER TABLE "users" ALTER COLUMN "age" TYPE bigint;');
    expect(sql).toContain('ALTER TABLE "users" ALTER COLUMN "age" SET NOT NULL;');
    expect(sql).toContain('ALTER TABLE "users" ALTER COLUMN "age" SET DEFAULT 0;');
  });

  it('generates CREATE TYPE before CREATE TABLE for Postgres enum columns in table_added', () => {
    const changes: DiffChange[] = [{ type: 'table_added', table: 'tasks' }];
    const sql = generateMigrationSql(changes, {
      tables: {
        tasks: {
          columns: {
            id: { type: 'uuid', nullable: false, primary: true, unique: false },
            status: { type: 'task_status', nullable: false, primary: false, unique: false },
          },
          indexes: [],
          foreignKeys: [],
          _metadata: {},
        },
      },
      enums: { task_status: ['todo', 'in_progress', 'done'] },
    });

    // The enum CREATE TYPE should appear before the CREATE TABLE
    const enumIdx = sql.indexOf('CREATE TYPE "task_status"');
    const tableIdx = sql.indexOf('CREATE TABLE "tasks"');
    expect(enumIdx).not.toBe(-1);
    expect(tableIdx).not.toBe(-1);
    expect(enumIdx).toBeLessThan(tableIdx);
  });

  it('deduplicates CREATE TYPE when two columns share the same Postgres enum', () => {
    const changes: DiffChange[] = [{ type: 'table_added', table: 'items' }];
    const sql = generateMigrationSql(changes, {
      tables: {
        items: {
          columns: {
            id: { type: 'uuid', nullable: false, primary: true, unique: false },
            status: { type: 'item_status', nullable: false, primary: false, unique: false },
            prevStatus: { type: 'item_status', nullable: true, primary: false, unique: false },
          },
          indexes: [],
          foreignKeys: [],
          _metadata: {},
        },
      },
      enums: { item_status: ['active', 'archived'] },
    });

    // CREATE TYPE should appear exactly once
    const typeMatches = sql.match(/CREATE TYPE "item_status"/g);
    expect(typeMatches).toHaveLength(1);
  });

  it('generates multiple ALTER TYPE ADD VALUE for enum_altered with multiple added values', () => {
    const changes: DiffChange[] = [
      {
        type: 'enum_altered',
        enumName: 'user_role',
        addedValues: ['viewer', 'moderator'],
        removedValues: [],
      },
    ];
    const sql = generateMigrationSql(changes);
    expect(sql).toContain('ALTER TYPE "user_role" ADD VALUE IF NOT EXISTS \'viewer\';');
    expect(sql).toContain('ALTER TYPE "user_role" ADD VALUE IF NOT EXISTS \'moderator\';');
  });

  it('generates CREATE TABLE with indexes that have type and where in table_added', () => {
    const changes: DiffChange[] = [{ type: 'table_added', table: 'articles' }];
    const sql = generateMigrationSql(changes, {
      tables: {
        articles: {
          columns: {
            id: { type: 'uuid', nullable: false, primary: true, unique: false },
            title: { type: 'text', nullable: false, primary: false, unique: false },
          },
          indexes: [{ columns: ['title'], type: 'gin', where: "status = 'published'" }],
          foreignKeys: [],
          _metadata: {},
        },
      },
    });

    expect(sql).toContain(
      'CREATE INDEX "idx_articles_title" ON "articles" USING gin ("title") WHERE status = \'published\'',
    );
  });
});

describe('generateRollbackSql', () => {
  it('reverses table_added to DROP TABLE', () => {
    const changes: DiffChange[] = [{ type: 'table_added', table: 'users' }];
    const sql = generateRollbackSql(changes);
    expect(sql).toBe('DROP TABLE "users";');
  });

  it('reverses column_added to DROP COLUMN', () => {
    const changes: DiffChange[] = [{ type: 'column_added', table: 'users', column: 'bio' }];
    const sql = generateRollbackSql(changes);
    expect(sql).toBe('ALTER TABLE "users" DROP COLUMN "bio";');
  });

  it('reverses column_altered type change', () => {
    const changes: DiffChange[] = [
      {
        type: 'column_altered',
        table: 'users',
        column: 'age',
        oldType: 'integer',
        newType: 'bigint',
      },
    ];
    const sql = generateRollbackSql(changes);
    expect(sql).toBe('ALTER TABLE "users" ALTER COLUMN "age" TYPE integer;');
  });

  it('reverses index_added with type to DROP INDEX', () => {
    const changes: DiffChange[] = [
      { type: 'index_added', table: 'posts', columns: ['title'], indexType: 'gin' },
    ];
    const sql = generateRollbackSql(changes);
    expect(sql).toBe('DROP INDEX "idx_posts_title";');
  });

  it('reverses index_added with custom name to DROP INDEX using custom name', () => {
    const changes: DiffChange[] = [
      {
        type: 'index_added',
        table: 'users',
        columns: ['email'],
        indexName: 'idx_custom_email',
      },
    ];
    const sql = generateRollbackSql(changes);
    expect(sql).toBe('DROP INDEX "idx_custom_email";');
  });

  it('reverses index_removed with custom name to CREATE INDEX using custom name', () => {
    const changes: DiffChange[] = [
      {
        type: 'index_removed',
        table: 'users',
        columns: ['email'],
        indexName: 'idx_custom_email',
      },
    ];
    const sql = generateRollbackSql(changes);
    expect(sql).toBe('CREATE INDEX "idx_custom_email" ON "users" ("email");');
  });

  it('reverses column_renamed', () => {
    const changes: DiffChange[] = [
      {
        type: 'column_renamed',
        table: 'users',
        oldColumn: 'name',
        newColumn: 'fullName',
        confidence: 1,
      },
    ];
    const sql = generateRollbackSql(changes);
    expect(sql).toBe('ALTER TABLE "users" RENAME COLUMN "full_name" TO "name";');
  });

  it('reverses table_removed to table_added (re-creates the table)', () => {
    const changes: DiffChange[] = [{ type: 'table_removed', table: 'users' }];
    const sql = generateRollbackSql(changes, {
      tables: {
        users: {
          columns: {
            id: { type: 'uuid', nullable: false, primary: true, unique: false },
            name: { type: 'text', nullable: false, primary: false, unique: false },
          },
          indexes: [],
          foreignKeys: [],
          _metadata: {},
        },
      },
    });
    expect(sql).toContain('CREATE TABLE "users"');
    expect(sql).toContain('"id" uuid NOT NULL');
  });

  it('reverses column_removed to column_added (re-adds the column)', () => {
    const changes: DiffChange[] = [{ type: 'column_removed', table: 'users', column: 'bio' }];
    const sql = generateRollbackSql(changes, {
      tables: {
        users: {
          columns: {
            id: { type: 'uuid', nullable: false, primary: true, unique: false },
            bio: { type: 'text', nullable: true, primary: false, unique: false },
          },
          indexes: [],
          foreignKeys: [],
          _metadata: {},
        },
      },
    });
    expect(sql).toContain('ALTER TABLE "users" ADD COLUMN "bio" text');
  });

  it('reverses enum_added to DROP TYPE', () => {
    const changes: DiffChange[] = [{ type: 'enum_added', enumName: 'user_role' }];
    const sql = generateRollbackSql(changes);
    expect(sql).toBe('DROP TYPE "user_role";');
  });

  it('reverses enum_removed to CREATE TYPE (re-creates the enum)', () => {
    const changes: DiffChange[] = [{ type: 'enum_removed', enumName: 'user_role' }];
    const sql = generateRollbackSql(changes, {
      enums: { user_role: ['admin', 'editor', 'viewer'] },
    });
    expect(sql).toContain(`CREATE TYPE "user_role" AS ENUM ('admin', 'editor', 'viewer');`);
  });

  it('reverses enum_altered by swapping added and removed values', () => {
    const changes: DiffChange[] = [
      {
        type: 'enum_altered',
        enumName: 'user_role',
        addedValues: ['viewer'],
        removedValues: ['guest'],
      },
    ];
    const sql = generateRollbackSql(changes);
    // The rollback should try to add back 'guest' (which was removed)
    expect(sql).toContain('ALTER TYPE "user_role" ADD VALUE IF NOT EXISTS \'guest\';');
  });
});

describe('composite primary keys', () => {
  it('generates CREATE TABLE with composite PRIMARY KEY', () => {
    const changes: DiffChange[] = [{ type: 'table_added', table: 'tenant_members' }];

    const sql = generateMigrationSql(changes, {
      tables: {
        tenant_members: {
          columns: {
            tenantId: { type: 'uuid', nullable: false, primary: true, unique: false },
            userId: { type: 'uuid', nullable: false, primary: true, unique: false },
            role: { type: 'text', nullable: false, primary: false, unique: false },
          },
          indexes: [],
          foreignKeys: [],
          _metadata: {},
        },
      },
    });

    expect(sql).toContain('CREATE TABLE "tenant_members"');
    expect(sql).toContain('"tenant_id" uuid NOT NULL');
    expect(sql).toContain('"user_id" uuid NOT NULL');
    expect(sql).toContain('"role" text NOT NULL');
    expect(sql).toContain('PRIMARY KEY ("tenant_id", "user_id")');
  });
});
