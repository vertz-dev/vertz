---
'@vertz/codegen': patch
'@vertz/cli': patch
---

The generated SDK no longer depends on `@vertz/ui`.

`@vertz/codegen`: the generated `client.ts` imports only `@vertz/fetch`. It no longer auto-wires an optimistic handler from `@vertz/ui` (`createOptimisticHandler(getEntityStore())`) or registers relation schemas (`registerRelationSchema`). `createClient({ optimistic })` still accepts an `OptimisticHandler` from `@vertz/fetch` and passes it to the entity SDKs; there is no default handler, and `optimistic: false` is no longer accepted. The generated `access.d.ts` augments `EntitlementRegistry` in `@vertz/server` only (the `@vertz/ui/auth` block is gone). The router augmentation (`router.d.ts`, typed `useRouter()`) is no longer generated, and `generateRelationManifest` / `RelationManifestEntry` are removed from the package exports.

`@vertz/cli`: `vertz create --template` accepts only `api`, and its help text no longer lists the removed `hello-world`, `todo-app` and `landing-page` templates.
