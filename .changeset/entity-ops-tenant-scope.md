---
'@vertz/server': patch
---

`ctx.entity` and `ctx.entities.*` inside entity actions, hooks and service handlers now apply the caller's tenant scope, the same as the entity's routes: reads only return rows of the caller's tenant, `update`/`delete` on another tenant's row throw `EntityNotFoundError`, and `create` takes the tenant from the caller. Access rules are still not evaluated for these operations.

Behaviour changes:

- `ctx.entities.<name>.create()` rejects a tenant column that differs from the caller's tenant (it used to write whatever was passed). Seeding another tenant, e.g. from `after.create` of a new workspace, or writing from webhooks and scheduled jobs, should use the `db` client directly.
- Callers without a tenant create tenantless rows in directly scoped entities (any entity with a `tenantId` column, including `@vertz/agents` sessions) when the tenant column is nullable, keep its default when it has one, and get a clean `403` otherwise (previously a database error). They can't create rows in entities scoped through a parent.
- An update can no longer move a row to another tenant: the tenant column is ignored, and for entities scoped through a parent, a new parent must belong to the caller's tenant and can't be cleared (`403`). This applies to `PATCH` routes too.
- `EntityOperations.get()` is typed as possibly `null`.
- `EntityRegistry.createScopedProxy()` is replaced by `createRequestProxy(inject, caller)`, and request-scoped access to an entity without registered scoped operations throws instead of falling back to unscoped operations.
- Service handler contexts now carry `tenantLevel`.
