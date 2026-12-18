/**
 * ctx.entity / ctx.entities inside handlers apply the caller's tenant scope,
 * the same way the entity's CRUD routes do.
 */

import { describe, expect, it } from '@vertz/test';
import { EntityForbiddenError, EntityNotFoundError } from '@vertz/errors';
import { d } from '@vertz/db';
import { createEntityScope } from '../crud-pipeline';
import { entity } from '../entity';
import { createScopedEntityOps } from '../scoped-entity-ops';

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';

const docsTable = d.table('docs', {
  id: d.text().primary(),
  tenantId: d.text().nullable(),
  title: d.text(),
});
const docsModel = d.model(docsTable);

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

function matches(row: Row, where: Where | undefined): boolean {
  return Object.entries(where ?? {}).every(([key, value]) => {
    if (key === 'AND') return (value as Where[]).every((w) => matches(row, w));
    if (value !== null && typeof value === 'object' && 'in' in value) {
      return (value as { in: unknown[] }).in.includes(row[key]);
    }
    return row[key] === value;
  });
}

/** In-memory adapter that honours `where`, like the database bridge. */
function createDb(seed: Row[]) {
  const rows = seed.map((r) => ({ ...r }));
  const find = (id: string, where?: Where) => rows.find((r) => matches(r, { ...where, id }));
  return {
    rows,
    async get(id: string, options?: { where?: Where }) {
      return find(id, options?.where) ?? null;
    },
    async list(options?: { where?: Where }) {
      const data = rows.filter((r) => matches(r, options?.where));
      return { data, total: data.length };
    },
    async create(data: Row) {
      rows.push({ ...data });
      return { ...data };
    },
    async update(id: string, data: Row, options?: { where?: Where }) {
      const row = find(id, options?.where);
      if (!row) throw new Error('not found');
      Object.assign(row, data);
      return { ...row };
    },
    async delete(id: string, options?: { where?: Where }) {
      const row = find(id, options?.where);
      if (!row) return null;
      rows.splice(rows.indexOf(row), 1);
      return row;
    },
  };
}

const notesTable = d.table('notes', {
  id: d.text().primary(),
  projectId: d.text(),
  title: d.text(),
});
const notesModel = d.model(notesTable);

function docsOps(caller: { tenantId: string | null }, options: { tenantScoped?: boolean } = {}) {
  const def = entity('docs', { model: docsModel, access: {}, ...options });
  const db = createDb([
    { id: 'a1', tenantId: TENANT_A, title: 'A doc' },
    { id: 'b1', tenantId: TENANT_B, title: 'B doc' },
  ]);
  const ops = createScopedEntityOps(def as never, db as never, createEntityScope(def as never), {
    userId: 'user-1',
    tenantId: caller.tenantId,
    tenantLevel: null,
  });
  return { ops, db };
}

describe('Feature: tenant-scoped ctx.entities', () => {
  describe('Given rows of tenants A and B in a directly scoped entity', () => {
    describe('When scoped ops for a tenant A caller call get() on a row of B', () => {
      it('Then returns null', async () => {
        const { ops } = docsOps({ tenantId: TENANT_A });

        expect(await ops.get('b1')).toBeNull();
      });
    });

    describe('When they call get() on their own row', () => {
      it('Then returns the row', async () => {
        const { ops } = docsOps({ tenantId: TENANT_A });

        expect(await ops.get('a1')).toEqual({ id: 'a1', tenantId: TENANT_A, title: 'A doc' });
      });
    });

    describe('When they call list()', () => {
      it('Then returns only rows of tenant A', async () => {
        const { ops } = docsOps({ tenantId: TENANT_A });

        const result = await ops.list();

        expect(result.items.map((r: Row) => r.id)).toEqual(['a1']);
      });

      it('Then a where on the tenant column can not widen the result', async () => {
        const { ops } = docsOps({ tenantId: TENANT_A });

        const result = await ops.list({ where: { tenantId: TENANT_B } } as never);

        expect(result.items).toEqual([]);
      });
    });

    describe('When they call update() on a row of B', () => {
      it('Then rejects with EntityNotFoundError and leaves the row unchanged', async () => {
        const { ops, db } = docsOps({ tenantId: TENANT_A });

        await expect(ops.update('b1', { title: 'pwned' })).rejects.toBeInstanceOf(
          EntityNotFoundError,
        );
        expect(db.rows.find((r) => r.id === 'b1')?.title).toBe('B doc');
      });
    });

    describe('When they update their own row with another tenantId', () => {
      it('Then the row stays in tenant A', async () => {
        const { ops, db } = docsOps({ tenantId: TENANT_A });

        await ops.update('a1', { title: 'edited', tenantId: TENANT_B });

        expect(db.rows.find((r) => r.id === 'a1')).toEqual({
          id: 'a1',
          tenantId: TENANT_A,
          title: 'edited',
        });
      });
    });

    describe('When their row disappears between the check and the update', () => {
      it('Then rejects with EntityNotFoundError instead of the raw write error', async () => {
        const { ops, db } = docsOps({ tenantId: TENANT_A });
        const get = db.get.bind(db);
        let calls = 0;
        db.get = async (id, options) => (++calls === 1 ? get(id, options) : null);
        db.update = async () => {
          throw new Error('write failed: 0 rows');
        };

        await expect(ops.update('a1', { title: 'late' })).rejects.toBeInstanceOf(
          EntityNotFoundError,
        );
      });
    });

    describe('When they call delete() on a row of B', () => {
      it('Then rejects with EntityNotFoundError and keeps the row', async () => {
        const { ops, db } = docsOps({ tenantId: TENANT_A });

        await expect(ops.delete('b1')).rejects.toBeInstanceOf(EntityNotFoundError);
        expect(db.rows.some((r) => r.id === 'b1')).toBe(true);
      });
    });

    describe('When they call create() without a tenantId', () => {
      it('Then the stored row has tenantId A', async () => {
        const { ops, db } = docsOps({ tenantId: TENANT_A });

        await ops.create({ id: 'a2', title: 'new' });

        expect(db.rows.find((r) => r.id === 'a2')?.tenantId).toBe(TENANT_A);
      });
    });

    describe('When they call create() with tenantId of B', () => {
      it('Then rejects with EntityForbiddenError instead of silently moving the row', async () => {
        const { ops, db } = docsOps({ tenantId: TENANT_A });

        await expect(
          ops.create({ id: 'a3', title: 'new', tenantId: TENANT_B }),
        ).rejects.toBeInstanceOf(EntityForbiddenError);
        expect(db.rows.some((r) => r.id === 'a3')).toBe(false);
      });
    });
  });

  describe('Given a caller without tenantId', () => {
    it('Then list() on a tenant-scoped entity returns no rows', async () => {
      const { ops } = docsOps({ tenantId: null });

      expect((await ops.list()).items).toEqual([]);
    });

    it('Then create() on a directly scoped entity stores an empty tenant column', async () => {
      const { ops, db } = docsOps({ tenantId: null });

      await ops.create({ id: 'x', title: 'x' });

      expect(db.rows.find((r) => r.id === 'x')?.tenantId).toBeNull();
    });

    it('Then create() naming a tenant is rejected', async () => {
      const { ops } = docsOps({ tenantId: null });

      await expect(ops.create({ id: 'y', title: 'y', tenantId: TENANT_B })).rejects.toBeInstanceOf(
        EntityForbiddenError,
      );
    });
  });

  describe('Given a caller without tenantId and a non-nullable tenant column', () => {
    it('Then create() rejects with EntityForbiddenError instead of a database error', async () => {
      const strictModel = d.model(
        d.table('strict_docs', { id: d.text().primary(), tenantId: d.text(), title: d.text() }),
      );
      const def = entity('strict-docs', { model: strictModel, access: {} });
      const ops = createScopedEntityOps(
        def as never,
        createDb([]) as never,
        createEntityScope(def as never),
        { userId: 'user-1', tenantId: null, tenantLevel: null },
      );

      await expect(ops.create({ id: 's1', title: 'x' })).rejects.toThrow('requires a tenant');
    });
  });

  describe('Given a caller without tenantId and a tenant column with a default', () => {
    it('Then create() keeps the column default', async () => {
      const defaultedModel = d.model(
        d.table('shared_docs', {
          id: d.text().primary(),
          tenantId: d.text().default('public'),
          title: d.text(),
        }),
      );
      const def = entity('shared-docs', { model: defaultedModel, access: {} });
      const db = createDb([]);
      const ops = createScopedEntityOps(
        def as never,
        db as never,
        createEntityScope(def as never),
        {
          userId: 'user-1',
          tenantId: null,
          tenantLevel: null,
        },
      );

      await ops.create({ id: 'p1', title: 'x' });

      expect(db.rows.find((r) => r.id === 'p1')).not.toHaveProperty('tenantId');
    });
  });

  describe('Given an entity with tenantScoped: false', () => {
    it('Then get() returns rows of any tenant', async () => {
      const { ops } = docsOps({ tenantId: TENANT_A }, { tenantScoped: false });

      expect(await ops.get('b1')).toEqual({ id: 'b1', tenantId: TENANT_B, title: 'B doc' });
    });
  });

  describe('Given an indirectly scoped entity (notes → projects → tenant)', () => {
    function notesOps() {
      const def = entity('notes', { model: notesModel, access: {} });
      const db = createDb([
        { id: 'n1', projectId: 'p-a', title: 'A note' },
        { id: 'n2', projectId: 'p-b', title: 'B note' },
      ]);
      const projectTenant: Record<string, string> = { 'p-a': TENANT_A, 'p-b': TENANT_B };
      const scope = createEntityScope(def as never, {
        tenantChain: {
          hops: [{ tableName: 'projects', foreignKey: 'projectId', targetColumn: 'id' }],
          tenantColumn: 'tenantId',
        },
        // Resolves project ids by tenant (chain walk) or by id (parent existence check)
        queryParentIds: async (_table, where) => {
          const w = where as { tenantId?: string; id?: string };
          if (w.id) return projectTenant[w.id] ? [w.id] : [];
          return Object.keys(projectTenant).filter((id) => projectTenant[id] === w.tenantId);
        },
      });
      const ops = createScopedEntityOps(def as never, db as never, scope, {
        userId: 'user-1',
        tenantId: TENANT_A,
        tenantLevel: null,
      });
      return { ops, db };
    }

    it('Then list() only returns notes whose project belongs to the tenant', async () => {
      const { ops } = notesOps();

      const result = await ops.list();

      expect(result.items.map((r: Row) => r.id)).toEqual(['n1']);
    });

    it('Then create() under a project of another tenant is forbidden', async () => {
      const { ops, db } = notesOps();

      await expect(ops.create({ id: 'n3', projectId: 'p-b', title: 'x' })).rejects.toBeInstanceOf(
        EntityForbiddenError,
      );
      expect(db.rows.some((r) => r.id === 'n3')).toBe(false);
    });

    it('Then create() by a caller without a tenant is forbidden', async () => {
      const def = entity('notes', { model: notesModel, access: {} });
      const db = createDb([]);
      const scope = createEntityScope(def as never, {
        tenantChain: {
          hops: [{ tableName: 'projects', foreignKey: 'projectId', targetColumn: 'id' }],
          tenantColumn: 'tenantId',
        },
        queryParentIds: async () => ['p-a'],
      });
      const ops = createScopedEntityOps(def as never, db as never, scope, {
        userId: 'user-1',
        tenantId: null,
        tenantLevel: null,
      });

      await expect(ops.create({ id: 'n9', projectId: 'p-a', title: 'x' })).rejects.toBeInstanceOf(
        EntityForbiddenError,
      );
    });

    it('Then update() with an undefined parent leaves the parent alone', async () => {
      const { ops, db } = notesOps();

      await ops.update('n1', { title: 'edited', projectId: undefined });

      expect(db.rows.find((r) => r.id === 'n1')).toMatchObject({
        projectId: 'p-a',
        title: 'edited',
      });
    });

    it('Then update() can not clear the parent and drop the note out of every tenant', async () => {
      const { ops } = notesOps();

      await expect(ops.update('n1', { projectId: null })).rejects.toThrow("can't be cleared");
    });

    it('Then update() can not move a note to a project of another tenant', async () => {
      const { ops, db } = notesOps();

      await expect(ops.update('n1', { projectId: 'p-b' })).rejects.toBeInstanceOf(
        EntityForbiddenError,
      );
      expect(db.rows.find((r) => r.id === 'n1')?.projectId).toBe('p-a');
    });
  });
});
