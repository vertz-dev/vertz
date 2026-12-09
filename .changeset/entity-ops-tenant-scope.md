---
'@vertz/server': patch
---

`ctx.entity` and `ctx.entities.*` inside entity actions, hooks and service handlers now apply the caller's tenant scope, the same as the entity's routes: reads only return rows of the caller's tenant, `update`/`delete` on another tenant's row throw `EntityNotFoundError`, and `create` takes the tenant from the caller. Access rules are still not evaluated for these operations.

Behaviour changes:

- Creating rows in a tenant-scoped entity requires a caller tenant, both through the create route and through `ctx.entities`. Public or tenantless handlers (webhooks, scheduled jobs) that write tenant data should use the `db` client directly.
- An update can no longer move a row to another tenant: the tenant column is ignored, and for entities scoped through a parent, a new parent must belong to the caller's tenant (`403` otherwise). This applies to `PATCH` routes too.
- `EntityOperations.get()` is typed as possibly `null`.
- `EntityRegistry.createScopedProxy()` is replaced by `createRequestProxy(inject, caller)`, and request-scoped access to an entity without registered scoped operations throws instead of falling back to unscoped operations.
- Service handler contexts now carry `tenantLevel`.
