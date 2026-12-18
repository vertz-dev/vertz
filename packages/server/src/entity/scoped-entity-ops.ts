import { EntityForbiddenError, EntityNotFoundError } from '@vertz/errors';
import type { EntityDbAdapter, ListOptions } from '@vertz/db';
import type { EntityId, EntityScope, ScopeCaller } from './crud-pipeline';
import type { EntityOperations } from './entity-operations';
import { stripHiddenFields } from './field-filter';
import type { EntityDefinition } from './types';
import { mergeWhere } from './where-merge';

/**
 * Entity operations bound to a caller, for `ctx.entity` / `ctx.entities` inside handlers.
 *
 * Applies the caller's tenant scope exactly like the entity's CRUD routes: reads and
 * writes only reach rows of the caller's tenant, and `create` takes the tenant from the
 * caller. Access rules are not evaluated: handler code is trusted and already passed the
 * rule of the operation that invoked it.
 */
export function createScopedEntityOps(
  def: EntityDefinition,
  db: EntityDbAdapter,
  scope: EntityScope,
  caller: ScopeCaller,
): EntityOperations {
  const table = def.model.table;
  const strip = (row: unknown) => stripHiddenFields(table, row as Record<string, unknown>);

  async function whereOptions() {
    const where = await scope.rowWhere(caller);
    return where ? { where } : undefined;
  }

  async function loadOrThrow(id: EntityId) {
    const options = await whereOptions();
    const row = await db.get(id, options);
    if (!row) throw new EntityNotFoundError(`${def.name} not found`);
    return options;
  }

  return {
    async get(id: EntityId) {
      const row = await db.get(id, await whereOptions());
      return row ? strip(row) : null;
    },

    async list(options?: ListOptions) {
      const where = mergeWhere(
        options?.where as Record<string, unknown> | undefined,
        await scope.rowWhere(caller),
      );
      const result = await db.list({ ...options, ...(where && { where }) });
      const items = Array.isArray(result) ? result : (result.data ?? []);
      const total = Array.isArray(result) ? result.length : (result.total ?? items.length);
      return {
        items: items.map(strip),
        total,
        limit: options?.limit ?? 20,
        nextCursor: null,
        hasNextPage: false,
      };
    },

    async create(data: Record<string, unknown>) {
      // Naming a tenant other than the caller's is a mistake (e.g. seeding another tenant
      // from a hook): fail loudly instead of silently writing into the caller's tenant.
      const column = scope.directTenantColumn;
      if (column && data[column] !== undefined) {
        const callerTenant = caller.tenantId ? await scope.resolveTenantIdForFilter(caller) : null;
        if (data[column] !== callerTenant) {
          throw new EntityForbiddenError(
            `${def.name}.${column} must be the caller's tenant for this entity ` +
              `(${String(callerTenant)}); omit it to have it set, or use the db client to ` +
              `write into another tenant`,
          );
        }
      }
      const scoped = await scope.scopeCreateInput(caller, data);
      if (!scoped.ok) throw scoped.error;
      return strip(await db.create(scoped.data));
    },

    async update(id: EntityId, data: Record<string, unknown>) {
      const options = await loadOrThrow(id);
      // Rows can't be moved to another tenant through the scoped ops
      const scoped = await scope.scopeUpdateInput(caller, data);
      if (!scoped.ok) throw scoped.error;
      try {
        return strip(await db.update(id, scoped.data, options));
      } catch (error) {
        // Lost a race with a concurrent delete or tenant change: report it as not found
        if (!(await db.get(id, options))) throw new EntityNotFoundError(`${def.name} not found`);
        throw error;
      }
    },

    async delete(id: EntityId) {
      const options = await loadOrThrow(id);
      await db.delete(id, options);
    },
  } as EntityOperations;
}
