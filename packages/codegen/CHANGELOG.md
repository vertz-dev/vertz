# @vertz/codegen

## 0.2.81

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.81

## 0.2.80

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.80

## 0.2.79

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.79

## 0.2.78

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.78

## 0.2.77

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.77

## 0.2.76

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.76

## 0.2.75

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.75

## 0.2.74

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.74

## 0.2.73

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.73

## 0.2.72

### Patch Changes

- [#2774](https://github.com/vertz-dev/vertz/pull/2774) [`8493aee`](https://github.com/vertz-dev/vertz/commit/8493aee0c1157a2a0f78b2579e29e1fbd70e629e) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - feat(codegen): generate typed SDK for services (#2759)

  `vtz codegen` now emits fully typed SDKs for `service()` definitions, not just
  entities. The compiler walks `action({ body, response })` schemas via the
  `SchemaLike<T>.parse()` contract and surfaces the resolved field shapes on
  the IR. The codegen pipeline then emits:

  - `types/services/{name}.ts` — `${ActionPascal}${ServicePascal}Input` /
    `Output` interfaces with TS_TYPE_MAP (date → string for JSON transport).
  - `services/{name}.ts` — SDK with `(body: InputType)` signatures and
    `client.<method><OutputType>()` calls. Falls back to `unknown` when a
    schema can't be resolved.

  Callers like `api.ai.parse({ projectId, message })` now get full compile-time
  type safety, preserving SSR integration, caching, and optimistic updates
  without falling back to raw `fetch()`.

  Also includes a deny-by-default access filter: service actions with no
  `access` entry resolved to `'function'` are now excluded from generated
  SDKs (previously they leaked through).

- Updated dependencies [[`8493aee`](https://github.com/vertz-dev/vertz/commit/8493aee0c1157a2a0f78b2579e29e1fbd70e629e)]:
  - @vertz/compiler@0.2.72

## 0.2.71

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.71

## 0.2.70

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.70

## 0.2.69

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.69

## 0.2.68

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.68

## 0.2.67

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.67

## 0.2.66

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.66

## 0.2.65

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.65

## 0.2.64

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.64

## 0.2.63

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.63

## 0.2.62

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.62

## 0.2.61

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.61

## 0.2.60

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.60

## 0.2.59

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.59

## 0.2.58

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.58

## 0.2.57

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.57

## 0.2.56

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.56

## 0.2.55

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.55

## 0.2.54

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.54

## 0.2.53

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.53

## 0.2.52

### Patch Changes

- [#2398](https://github.com/vertz-dev/vertz/pull/2398) [`a350ab7`](https://github.com/vertz-dev/vertz/commit/a350ab7c97705b74e8309f23bb06a43a6530fd39) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Generate type-safe query parameters for SDK list/get methods. Entities with expose config get typed WhereInput, OrderByInput, IncludeInput, ListQuery, and GetQuery interfaces. Entities without expose fall back to VertzQLParams.

- Updated dependencies [[`a350ab7`](https://github.com/vertz-dev/vertz/commit/a350ab7c97705b74e8309f23bb06a43a6530fd39)]:
  - @vertz/compiler@0.2.52

## 0.2.51

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.51

## 0.2.50

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.50

## 0.2.49

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.49

## 0.2.48

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.48

## 0.2.47

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.47

## 0.2.46

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.46

## 0.2.45

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.45

## 0.2.44

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.44

## 0.2.43

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.43

## 0.2.42

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.42

## 0.2.41

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.41

## 0.2.40

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.40

## 0.2.39

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.39

## 0.2.38

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.38

## 0.2.37

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.37

## 0.2.36

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.36

## 0.2.35

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.35

## 0.2.34

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.34

## 0.2.33

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.33

## 0.2.32

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.32

## 0.2.31

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.31

## 0.2.30

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.30

## 0.2.29

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.29

## 0.2.28

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.28

## 0.2.27

### Patch Changes

- [#1763](https://github.com/vertz-dev/vertz/pull/1763) [`aa704de`](https://github.com/vertz-dev/vertz/commit/aa704de973e3f661e297d1a3cd2aef6cabdfd02c) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Add RLS pipeline: snapshot-based policy diffing, migration integration, structured codegen output, and per-request SET LOCAL scoping for tenant isolation

- Updated dependencies []:
  - @vertz/compiler@0.2.27

## 0.2.26

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.26

## 0.2.25

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.25

## 0.2.24

### Patch Changes

- [#1707](https://github.com/vertz-dev/vertz/pull/1707) [`adea2f1`](https://github.com/vertz-dev/vertz/commit/adea2f15f306d09ecebc56fc1f3841ff4b14b2ba) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Auto-invalidate tenant-scoped queries on tenant switch. When `switchTenant()` succeeds, all active queries with `tenantScoped: true` metadata are automatically cleared and refetched, preventing stale cross-tenant data from being visible.

  **What changed:**

  - `EntityQueryMeta` now includes an optional `tenantScoped` boolean field
  - `registerActiveQuery()` accepts an optional `clearData` callback for data clearing before refetch
  - `invalidateTenantQueries()` exported from `@vertz/ui` — clears data + refetches all tenant-scoped queries
  - `TenantProvider.switchTenant()` calls `invalidateTenantQueries()` automatically on success
  - Codegen emits `tenantScoped: true/false` in entity SDK descriptors based on entity configuration
  - `QueryEnvelopeStore` gains a `delete(queryKey)` method for per-key cleanup

- Updated dependencies []:
  - @vertz/compiler@0.2.24

## 0.2.23

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.23

## 0.2.22

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.22

## 0.2.21

### Patch Changes

- [#1466](https://github.com/vertz-dev/vertz/pull/1466) [`39894f6`](https://github.com/vertz-dev/vertz/commit/39894f6afa95e5e532d625599a6fe80fc47c3574) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Generate `.min(1)` for non-optional string fields in input schemas and attach `.meta.bodySchema` to update SDK methods

- Updated dependencies []:
  - @vertz/compiler@0.2.21

## 0.2.20

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.20

## 0.2.19

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.19

## 0.2.18

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.18

## 0.2.17

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.17

## 0.2.16

### Patch Changes

- [#1116](https://github.com/vertz-dev/vertz/pull/1116) [`24b81a2`](https://github.com/vertz-dev/vertz/commit/24b81a26f0064863c1e50cdd17c0fe0fc022f6ea) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Add `AccessAnalyzer` to extract `defineAccess()` config and `AccessTypesGenerator` to emit typed entitlement unions, making `ctx.can('typo')` a compile error. Add `RlsPolicyGenerator` to generate RLS policies from `rules.where()` conditions. Add `EntitlementRegistry` + `Entitlement` type to `@vertz/server` and `@vertz/ui/auth` for type-safe entitlement narrowing.

- [#1105](https://github.com/vertz-dev/vertz/pull/1105) [`6317fa3`](https://github.com/vertz-dev/vertz/commit/6317fa32f4f442451db00461b6f891388d66b99e) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Wire create() mutations through OptimisticHandler for MutationEventBus emission, enabling automatic list query revalidation after entity creation

- [#1131](https://github.com/vertz-dev/vertz/pull/1131) [`ab3f364`](https://github.com/vertz-dev/vertz/commit/ab3f36478018245cc9473217a9a3bf7b04c6a5cb) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Export EntitySchemaManifest, EntitySchemaManifestEntry, and EntitySchemaRelation types from @vertz/codegen. Update @vertz/ui-server to import from the canonical source instead of maintaining duplicate definitions.

- [#1132](https://github.com/vertz-dev/vertz/pull/1132) [`541305e`](https://github.com/vertz-dev/vertz/commit/541305e8f98f2cdcc3bbebd992418680402677fb) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - feat: VertzQL relation queries with where/orderBy/limit support

  Breaking change to EntityRelationsConfig: flat field maps replaced with structured
  RelationConfigObject containing `select`, `allowWhere`, `allowOrderBy`, `maxLimit`.

  - Extended VertzQL include entries to support `where`, `orderBy`, `limit`, nested `include`
  - Recursive include validation with path-prefixed errors and maxLimit clamping
  - Include pass-through from route handler → CRUD pipeline → DB adapter
  - GetOptions added to EntityDbAdapter.get() for include on single-entity fetch
  - Codegen IR and entity schema manifest include allowWhere/allowOrderBy/maxLimit

- Updated dependencies [[`24b81a2`](https://github.com/vertz-dev/vertz/commit/24b81a26f0064863c1e50cdd17c0fe0fc022f6ea), [`541305e`](https://github.com/vertz-dev/vertz/commit/541305e8f98f2cdcc3bbebd992418680402677fb)]:
  - @vertz/compiler@0.2.16

## 0.2.15

### Patch Changes

- [#1102](https://github.com/vertz-dev/vertz/pull/1102) [`d0f0941`](https://github.com/vertz-dev/vertz/commit/d0f09419950bd0d6d9229a11fa9bf07f632fb85d) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Generate router module augmentations so `useRouter()` picks up app route types by default after codegen.

  Change router navigation to use a TanStack-style input object with route patterns
  plus typed params, e.g. `navigate({ to: '/tasks/:id', params: { id: '123' } })`,
  with search params passed in the same object.

- Updated dependencies []:
  - @vertz/compiler@0.2.15

## 0.2.14

### Patch Changes

- Updated dependencies [[`3254588`](https://github.com/vertz-dev/vertz/commit/3254588a2cfb3590eebda53a4648256cc4d51139)]:
  - @vertz/compiler@0.2.14

## 0.2.13

### Patch Changes

- [#950](https://github.com/vertz-dev/vertz/pull/950) [`a5ceec8`](https://github.com/vertz-dev/vertz/commit/a5ceec812613d92f7261407e86b1a39993687a7a) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Automatic optimistic updates for entity mutations.

  EntityStore gains an optimistic layer stack (applyLayer/commitLayer/rollbackLayer) that overlays in-flight mutation patches on top of server-truth base data. MutationDescriptor in @vertz/fetch orchestrates the apply→fetch→commit/rollback lifecycle. The query() source switcher reads entity-backed data from EntityStore, so optimistic patches propagate reactively to all consuming queries. Generated createClient auto-wires the handler — zero boilerplate for `await api.todos.update(id, { completed: true })` to optimistically update all queries immediately.

- [#1038](https://github.com/vertz-dev/vertz/pull/1038) [`3a79c2f`](https://github.com/vertz-dev/vertz/commit/3a79c2fad5bfbaed61f252cf2b908592e12a82bd) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Deep normalization for EntityStore — cross-entity reactive resolution.

  Write-side: `merge()` extracts nested entity objects, stores them separately, and replaces inline references with bare IDs. Read-side: `resolveReferences()` inside computed signals resolves bare IDs back to live entity objects, creating reactive subscriptions that propagate cross-entity updates automatically.

  Includes relation schema registry (`registerRelationSchema`), reference counting (`addRef`/`removeRef`), smart eviction (`evictOrphans`), and codegen integration to emit `registerRelationSchema` calls in generated client code.

- Updated dependencies []:
  - @vertz/compiler@0.2.13

## 0.2.12

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.12

## 0.2.11

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.11

## 0.2.8

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.8

## 0.2.7

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.7

## 0.2.6

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.6

## 0.2.5

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.5

## 0.2.4

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.4

## 0.2.3

### Patch Changes

- [#878](https://github.com/vertz-dev/vertz/pull/878) [`62dddcb`](https://github.com/vertz-dev/vertz/commit/62dddcbcb4943b12a04bca8466b09ae21901070b) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Remove `private: true` so the package is published to npm. Required by `@vertz/cli` at runtime.

- Updated dependencies [[`62dddcb`](https://github.com/vertz-dev/vertz/commit/62dddcbcb4943b12a04bca8466b09ae21901070b)]:
  - @vertz/compiler@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies []:
  - @vertz/compiler@0.2.2

## 0.2.0

### Minor Changes

- [#323](https://github.com/vertz-dev/vertz/pull/323) [`6814cd8`](https://github.com/vertz-dev/vertz/commit/6814cd8da818cd0b36deaea132ca589cf6a03a89) Thanks [@vertz-tech-lead](https://github.com/apps/vertz-tech-lead)! - Add typed routes, params, and response types in test app. New emit-routes generator in codegen.

### Patch Changes

- Updated dependencies [[`6669f6f`](https://github.com/vertz-dev/vertz/commit/6669f6f73733376816f99c1658803475cf91a5bb)]:
  - @vertz/compiler@0.2.0
