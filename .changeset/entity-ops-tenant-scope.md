---
'@vertz/server': patch
---

`ctx.entity` and `ctx.entities.*` inside entity actions, hooks and service handlers now apply the caller's tenant scope, the same as the entity's routes: reads only return rows of the caller's tenant, `update`/`delete` on another tenant's row throw `EntityNotFoundError`, and `create` takes the tenant from the caller. `EntityRegistry.createScopedProxy()` is replaced by `createRequestProxy(inject, caller)`.
