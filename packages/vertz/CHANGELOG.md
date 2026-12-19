# vertz

## 0.2.81

### Patch Changes

- Updated dependencies [[`94659ee`](https://github.com/vertz-dev/vertz/commit/94659ee307c42180eb605bf14ef44ac6d6ebadb9), [`9daf496`](https://github.com/vertz-dev/vertz/commit/9daf49692dea97817739103346943dfcd4989e3d)]:
  - @vertz/server@0.2.81
  - @vertz/db@0.2.81
  - @vertz/cli@0.2.81
  - @vertz/cloudflare@0.2.81
  - @vertz/errors@0.2.81
  - @vertz/fetch@0.2.81
  - @vertz/schema@0.2.81
  - @vertz/testing@0.2.81
  - @vertz/tui@0.2.81
  - @vertz/ui@0.2.81
  - @vertz/ui-auth@0.2.81
  - @vertz/ui-primitives@0.2.81
  - @vertz/ui-server@0.2.81

## 0.2.80

### Patch Changes

- [#2965](https://github.com/vertz-dev/vertz/pull/2965) [`06605b0`](https://github.com/vertz-dev/vertz/commit/06605b0ac447d3a3acf55e639a8173992c1d3a2c) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - fix(compiler): disambiguate context stable ids when two `createContext` calls share a variable name in the same file

  Closes [#2786](https://github.com/vertz-dev/vertz/issues/2786).

  `injectContextStableIds` generated the id as `{filePath}::{varName}`. Two `createContext()` calls in the same file with the same variable name (e.g. an inlined/formatted pair on one line, or a code-generated module) produced the same id, so the runtime context registry silently returned the same object for both — breaking Provider/useContext pairing.

  Both the Rust transform (`native/vertz-compiler-core/src/context_stable_ids.rs`) and the TypeScript sibling (`packages/ui-server/src/build-plugin/context-stable-ids.ts`) now track a per-name occurrence counter and suffix `@N` on repeats. The first occurrence of a name keeps the original `{filePath}::{varName}` id (so existing single-context files are unchanged); the second becomes `{filePath}::{varName}@1`, the third `@2`, and so on.

  A per-name counter is used rather than a source span because counters only shift when contexts are added or removed, whereas spans shift on any edit to earlier code — counters are more HMR-stable.

- [#2938](https://github.com/vertz-dev/vertz/pull/2938) [`682eb30`](https://github.com/vertz-dev/vertz/commit/682eb3067dbc11cfc09f882debaea9575edca4fe) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - fix(compiler): AOT threads hydration id onto the first element child of a fragment root

  Closes [#2784](https://github.com/vertz-dev/vertz/issues/2784).

  Previously, when an interactive component (a component with a `let` declaration) returned a JSX fragment, the AOT SSR transformer silently dropped the `data-v-id` marker. `fragment_to_string` took no `hydration_id` parameter, and the call site in `expr_to_string` passed the id into `element_to_string` but not into `fragment_to_string`. Result: the server-rendered HTML had no root marker the client hydrator could locate, so event handlers and signal subscriptions never attached — an invisible failure for any component written as `return <>...</>`.

  The AOT path now matches the runtime SSR behavior (where `inject_hydration_attr` already skips `document.createDocumentFragment()` and targets the first `__element(...)` call): the hydration id is threaded into `fragment_to_string`, and gets attached to the first element-or-fragment child. Text and expression children are skipped; nested fragments recurse, carrying the id down until an element is found or the fragment is exhausted.

- [#3019](https://github.com/vertz-dev/vertz/pull/3019) [`3accbd6`](https://github.com/vertz-dev/vertz/commit/3accbd6115a695beb58375b9c2d6031132f84549) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - fix(compiler): use span-overlap (not point) check for mutation ranges in signal transformer

  Closes [#2785](https://github.com/vertz-dev/vertz/issues/2785).

  `is_in_mutation_range` tested whether `ident.span.start` was a member of a recorded mutation range (`pos >= start && pos < end`). That contract relied on `mutation_analyzer` always recording a span that begins exactly at the identifier's first character — so any future tightening (e.g., the operator-only span for `+=`, or a span recorded on an inner sub-expression) would silently misclassify the identifier as outside the range and double-handle it by appending `.value` on top of the mutation rewrite.

  Replaced the point check with a span-overlap check (`ident.start < range.end && ident.end > range.start`), renamed the predicate to `overlaps_mutation_range`, and applied it at all three call sites: identifier reads, assignment-expression LHS, and update-expression targets.

- [#2991](https://github.com/vertz-dev/vertz/pull/2991) [`27ea038`](https://github.com/vertz-dev/vertz/commit/27ea038885c372ff6c448d0b1dfff71e0f4e4f21) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - fix(compiler): make early-return guards reactive in component bodies

  Closes [#2987](https://github.com/vertz-dev/vertz/issues/2987).

  A component of the shape `if (cond) return <Loading/>; return <Ready/>;` froze at the guard branch: the body ran once at mount and never re-ran when `cond` flipped. This broke the documented loading-UX pattern of `query().loading` + early return.

  The compiler now detects the guard shape (N consecutive `if (cond) return <jsx>;` at the top of a component body, followed by a single trailing `return <jsx>;`) and rewrites the body to wrap the main return in a chain of `__conditional(() => cond, () => branch, () => fallback)` calls, so the condition is re-evaluated reactively and the DOM swaps between branches without re-mounting the component.

  Guards with an `else` branch, multi-statement blocks, or non-guard statements between guards are left alone — the per-return mount-frame wrapper still handles them.

- [#2955](https://github.com/vertz-dev/vertz/pull/2955) [`2c1616c`](https://github.com/vertz-dev/vertz/commit/2c1616cbfea5fe43d6fea063cd849dee072452fc) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - feat(client): type `import.meta.main` in `vertz/client` and `@vertz/ui/client`

  Closes [#2811](https://github.com/vertz-dev/vertz/issues/2811).

  Follow-up to #2777. The vtz runtime (via deno_core) already sets `import.meta.main` on every module — `true` for the entry module, `false` for imported modules — so the standard "run if main" idiom works without any polyfill:

  ```ts
  // src/api/server.ts
  const app = createServer({
    /* ... */
  });
  export default app;

  if (import.meta.main) app.listen(env.PORT);
  ```

  Previously the type was only available to projects that pulled in `bun-types`. The client augmentation (`packages/ui/client.d.ts`) now declares `readonly main: boolean` alongside `hot`, so any tsconfig that includes `"types": ["vertz/client"]` (or `"@vertz/ui/client"`) gets it automatically. Scaffolded apps already have this entry.

  `bun-types` removed from `sites/dev-orchestrator` where it was only kept for this type.

- Updated dependencies [[`06605b0`](https://github.com/vertz-dev/vertz/commit/06605b0ac447d3a3acf55e639a8173992c1d3a2c), [`4855184`](https://github.com/vertz-dev/vertz/commit/485518401f703a3d7bd7a57199f548e83c1c16c9), [`513fe1e`](https://github.com/vertz-dev/vertz/commit/513fe1efdb84d9e1f71ade7bf3fe3b0ad34b7086), [`2840af4`](https://github.com/vertz-dev/vertz/commit/2840af4be81a3e9479cad8e9d65577c812b1490f), [`5b3838b`](https://github.com/vertz-dev/vertz/commit/5b3838b4cebf4e7436e8dee6c40d55ddb1d456fc), [`f426ce5`](https://github.com/vertz-dev/vertz/commit/f426ce57a57e7c23e84873250a94e9810ddcaeed), [`85707b2`](https://github.com/vertz-dev/vertz/commit/85707b2c90ed6022eb52075f791796b44d242f2c), [`2c1616c`](https://github.com/vertz-dev/vertz/commit/2c1616cbfea5fe43d6fea063cd849dee072452fc), [`e84adde`](https://github.com/vertz-dev/vertz/commit/e84adde7b0d46e554627e5c5c408309e2fa6d122)]:
  - @vertz/ui-server@0.2.80
  - @vertz/ui@0.2.80
  - @vertz/schema@0.2.80
  - @vertz/fetch@0.2.80
  - @vertz/server@0.2.80
  - @vertz/cli@0.2.80
  - @vertz/cloudflare@0.2.80
  - @vertz/db@0.2.80
  - @vertz/errors@0.2.80
  - @vertz/testing@0.2.80
  - @vertz/tui@0.2.80
  - @vertz/ui-auth@0.2.80
  - @vertz/ui-primitives@0.2.80

## 0.2.79

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.79
  - @vertz/cloudflare@0.2.79
  - @vertz/db@0.2.79
  - @vertz/errors@0.2.79
  - @vertz/fetch@0.2.79
  - @vertz/schema@0.2.79
  - @vertz/server@0.2.79
  - @vertz/testing@0.2.79
  - @vertz/tui@0.2.79
  - @vertz/ui@0.2.79
  - @vertz/ui-primitives@0.2.79
  - @vertz/ui-server@0.2.79
  - @vertz/ui-auth@0.2.20

## 0.2.78

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.78
  - @vertz/cloudflare@0.2.78
  - @vertz/db@0.2.78
  - @vertz/errors@0.2.78
  - @vertz/fetch@0.2.78
  - @vertz/schema@0.2.78
  - @vertz/server@0.2.78
  - @vertz/testing@0.2.78
  - @vertz/tui@0.2.78
  - @vertz/ui@0.2.78
  - @vertz/ui-primitives@0.2.78
  - @vertz/ui-server@0.2.78
  - @vertz/ui-auth@0.2.20

## 0.2.77

### Patch Changes

- [#2895](https://github.com/vertz-dev/vertz/pull/2895) [`368e138`](https://github.com/vertz-dev/vertz/commit/368e1382421dbbb78e02a6766143a38bce696d76) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - fix(vertz): auto-load `import.meta.hot` types when importing from any client-runtime subpath

  Closes [#2893](https://github.com/vertz-dev/vertz/issues/2893).

  The `vertz/client` type augmentation existed but required users to manually add `"types": ["vertz/client"]` to their tsconfig — a step easy to miss, leading to the TS2339 "Property 'hot' does not exist on type 'ImportMeta'" error reported in #2777 and then again in #2893.

  The client-runtime subpath declarations (`dist/ui.d.ts`, `dist/ui-components.d.ts`, `dist/ui-primitives.d.ts`, `dist/ui-auth.d.ts`) now start with `/// <reference types="vertz/client" />`, injected by a post-`tsc` step (`scripts/inject-client-reference.mjs`). Any file that imports from one of those subpaths — which includes every `create-vertz-app` scaffold's `entry-client.ts` — pulls in the `ImportMeta.hot` augmentation automatically, so `import.meta.hot?.accept()` typechecks with no tsconfig changes. Declaration sourcemaps are shifted by one line to stay accurate.

  The `"types": ["vertz/client"]` opt-in still works for cases where a file uses `import.meta.hot` without touching any of those subpaths.

- [#2917](https://github.com/vertz-dev/vertz/pull/2917) [`abffcd7`](https://github.com/vertz-dev/vertz/commit/abffcd7af0ec4e7ca134b9bee371c7d2d32858ff) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - feat(vertz): add `invalidate`, `decline`, `on`, `off` to `import.meta.hot`

  Closes [#2812](https://github.com/vertz-dev/vertz/issues/2812).

  The `vtz` compiler previously stripped `import.meta.hot` references entirely at build time, so calls to `accept()` / `dispose()` were no-ops under `vtz dev`. The compiler now rewrites `import.meta.hot` to a runtime lookup (`globalThis.__vtz_hot?.(import.meta.url)`) that resolves to a real per-module hot context exposed by the HMR client.

  New methods on `ImportMetaHot`:

  - `invalidate(message?)` — trigger a full page reload with an optional reason.
  - `decline()` — opt out of HMR for the current module; the next update targeting it falls back to a full reload.
  - `on(event, cb)` / `off(event, cb)` — subscribe to runtime events: `vertz:beforeUpdate`, `vertz:afterUpdate`, `vertz:beforeFullReload`, `vertz:invalidate`, `vertz:error`.

  `send()` (custom client → server events) and `prune()` (cleanup on module removal) are tracked as a follow-up — they require bidirectional WebSocket support and module-removal tracking.

- [#2926](https://github.com/vertz-dev/vertz/pull/2926) [`4d9b23d`](https://github.com/vertz-dev/vertz/commit/4d9b23d1cac81ab88388f044d5988b2d0704f363) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - feat(ui): add `@vertz/ui/client` subpath for UI-only consumers of `import.meta.hot` types [#2813]

  Apps that install `@vertz/ui` directly — component-library authors, or frontends that don't use the server/db layers — can now type `import.meta.hot` without pulling in the `vertz` meta-package:

  ```jsonc
  // tsconfig.json
  {
    "compilerOptions": {
      "types": ["@vertz/ui/client"]
    }
  }
  ```

  The canonical augmentation now lives in `@vertz/ui/client.d.ts`. `vertz/client` continues to work and resolves to the same shape — it re-exports `@vertz/ui/client` via a triple-slash reference, so the two subpaths cannot drift.

- Updated dependencies [[`81ffffe`](https://github.com/vertz-dev/vertz/commit/81ffffe18b499a18f8b83b5a78079baf40d7cc88), [`13c2ee6`](https://github.com/vertz-dev/vertz/commit/13c2ee6d7804e988e2b361af5c7e9a9c97e091ab), [`6a1adab`](https://github.com/vertz-dev/vertz/commit/6a1adab795218a347c96e831d0628457dd72b796), [`8f5b18b`](https://github.com/vertz-dev/vertz/commit/8f5b18b5d726148bc4613f28d2c752d6e5998f13), [`b7500f9`](https://github.com/vertz-dev/vertz/commit/b7500f9489d7bb65260ec7fff5f95b3fd4d95925), [`846b303`](https://github.com/vertz-dev/vertz/commit/846b303ef2a887208a397b9137cd32675a7dff4e), [`a81fd4f`](https://github.com/vertz-dev/vertz/commit/a81fd4fbd6b540ded6da83abf2d5afe35f7b242a), [`40c8a70`](https://github.com/vertz-dev/vertz/commit/40c8a70693665bf5c0a47bf957923ff57abbc41c), [`cc62c89`](https://github.com/vertz-dev/vertz/commit/cc62c89b5b126bb22a11fe1c1c89088857b3dca2), [`9819901`](https://github.com/vertz-dev/vertz/commit/9819901b97226bbdffb090a7261ee2e3828d163c), [`4d9b23d`](https://github.com/vertz-dev/vertz/commit/4d9b23d1cac81ab88388f044d5988b2d0704f363)]:
  - @vertz/db@0.2.77
  - @vertz/ui@0.2.77
  - @vertz/ui-server@0.2.77
  - @vertz/schema@0.2.77
  - @vertz/server@0.2.77
  - @vertz/cli@0.2.77
  - @vertz/cloudflare@0.2.77
  - @vertz/errors@0.2.77
  - @vertz/fetch@0.2.77
  - @vertz/testing@0.2.77
  - @vertz/tui@0.2.77
  - @vertz/ui-primitives@0.2.77
  - @vertz/ui-auth@0.2.20

## 0.2.76

### Patch Changes

- Updated dependencies [[`cf25bbb`](https://github.com/vertz-dev/vertz/commit/cf25bbb270186e25ca34a11f29d361e7113412bc), [`8a9546d`](https://github.com/vertz-dev/vertz/commit/8a9546d4725f5aa1572ab0dbf96e20abb6063413)]:
  - @vertz/db@0.2.76
  - @vertz/ui-primitives@0.2.76
  - @vertz/cli@0.2.76
  - @vertz/cloudflare@0.2.76
  - @vertz/errors@0.2.76
  - @vertz/fetch@0.2.76
  - @vertz/schema@0.2.76
  - @vertz/server@0.2.76
  - @vertz/testing@0.2.76
  - @vertz/tui@0.2.76
  - @vertz/ui@0.2.76
  - @vertz/ui-server@0.2.76
  - @vertz/ui-auth@0.2.20

## 0.2.75

### Patch Changes

- Updated dependencies [[`d0a9a2f`](https://github.com/vertz-dev/vertz/commit/d0a9a2fd27c2c69b5cddd4e5eca822915336ba53), [`84c68fc`](https://github.com/vertz-dev/vertz/commit/84c68fc7672891b6e65cdcd3096c872a1141a044)]:
  - @vertz/db@0.2.75
  - @vertz/fetch@0.2.75
  - @vertz/ui@0.2.75
  - @vertz/cli@0.2.75
  - @vertz/cloudflare@0.2.75
  - @vertz/errors@0.2.75
  - @vertz/schema@0.2.75
  - @vertz/server@0.2.75
  - @vertz/testing@0.2.75
  - @vertz/tui@0.2.75
  - @vertz/ui-primitives@0.2.75
  - @vertz/ui-server@0.2.75
  - @vertz/ui-auth@0.2.20

## 0.2.74

### Patch Changes

- Updated dependencies [[`b37301c`](https://github.com/vertz-dev/vertz/commit/b37301c4e18b628e1740e8bf96552348d3aad354), [`c566a44`](https://github.com/vertz-dev/vertz/commit/c566a445bd0d46e7341a7b3b082c0a0daac96a65)]:
  - @vertz/db@0.2.74
  - @vertz/server@0.2.74
  - @vertz/cli@0.2.74
  - @vertz/cloudflare@0.2.74
  - @vertz/errors@0.2.74
  - @vertz/fetch@0.2.74
  - @vertz/schema@0.2.74
  - @vertz/testing@0.2.74
  - @vertz/tui@0.2.74
  - @vertz/ui@0.2.74
  - @vertz/ui-primitives@0.2.74
  - @vertz/ui-server@0.2.74
  - @vertz/ui-auth@0.2.20

## 0.2.73

### Patch Changes

- [#2822](https://github.com/vertz-dev/vertz/pull/2822) [`a06aaae`](https://github.com/vertz-dev/vertz/commit/a06aaae48e5e5612c36b4dd29dd6e0adebdc776a) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Rename `vertz/env` → `vertz/client` so tsconfig `types` discoverability matches
  the Vite convention. The augmentation now correctly types `ImportMeta.hot` as
  `ImportMetaHot | undefined` (it only exists in dev), adds the `accept(cb)`
  callback overload for the in-repo HMR pattern, and drops the Bun-only
  `ImportMeta.main` property. Migrate by updating `tsconfig.json` to
  `"types": ["vertz/client"]` and call sites to `import.meta.hot?.accept()`.

  Closes #2777.

- Updated dependencies [[`7e80041`](https://github.com/vertz-dev/vertz/commit/7e80041df6d5708fb54177edeef8bd211e368c7c), [`c724744`](https://github.com/vertz-dev/vertz/commit/c724744924b75e215201c0d19b047f4b8a287044), [`5223868`](https://github.com/vertz-dev/vertz/commit/5223868cb3001349065cc246e0ca8a03ad9356f4), [`33aed0c`](https://github.com/vertz-dev/vertz/commit/33aed0c8ff4564ca2b4249e3a48a2552f8068d8b), [`b8253ad`](https://github.com/vertz-dev/vertz/commit/b8253ad485fba3fc04164db116ee0192e629b3d2)]:
  - @vertz/ui@0.2.73
  - @vertz/ui-server@0.2.73
  - @vertz/cli@0.2.73
  - @vertz/cloudflare@0.2.73
  - @vertz/db@0.2.73
  - @vertz/errors@0.2.73
  - @vertz/fetch@0.2.73
  - @vertz/schema@0.2.73
  - @vertz/server@0.2.73
  - @vertz/testing@0.2.73
  - @vertz/tui@0.2.73
  - @vertz/ui-primitives@0.2.73
  - @vertz/ui-auth@0.2.20

## 0.2.72

### Patch Changes

- [#2773](https://github.com/vertz-dev/vertz/pull/2773) [`303e119`](https://github.com/vertz-dev/vertz/commit/303e119c194bed3b532ce1842ed5293bcf974818) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - refactor: rename vtz plugin system for honesty

  Dev is vtz; production build uses a Bun-shaped factory whose purpose (not
  runtime) drives its name.

  **Breaking changes:**

  - `@vertz/ui-server/bun-plugin` subpath removed. Use `@vertz/ui-server/build-plugin`.
  - `vertz/ui-server/bun-plugin` subpath removed. Use `vertz/ui-server/build-plugin`.
  - `createVertzBunPlugin` → `createVertzBuildPlugin`.
  - `VertzBunPluginOptions` → `VertzBuildPluginOptions`.
  - `VertzBunPluginResult` → `VertzBuildPluginResult`.
  - `vtz --plugin` CLI flag removed (only Vertz is supported now).
  - `ReactPlugin` removed from Rust (including `PluginChoice::React` config,
    `.vertzrc` handling, `package.json` auto-detect, and embedded React
    fast-refresh assets).

  **Dead-code cleanup:**

  - All six `bun-plugin-shim.ts` files deleted from examples, benchmarks, and
    first-party packages. These were orphans — no `bunfig.toml` referenced them.
  - `docs/fullstack-app-setup.md` deleted (documented a setup that no longer worked).

- Updated dependencies [[`d8e23a1`](https://github.com/vertz-dev/vertz/commit/d8e23a13049afb0a8611c63081bf799dc9790f77), [`756742c`](https://github.com/vertz-dev/vertz/commit/756742c2eb9cc95e253d441eb79ad5de7a13f25c), [`c65900b`](https://github.com/vertz-dev/vertz/commit/c65900bfa0d3f53e958526c9c0109ed32bd06511), [`8bed545`](https://github.com/vertz-dev/vertz/commit/8bed5454aeeec6c374ceb43bccc92841442d87da), [`e2db646`](https://github.com/vertz-dev/vertz/commit/e2db646ea254b60c9bec01d51400c1c46c328c98), [`8d8976d`](https://github.com/vertz-dev/vertz/commit/8d8976dd3d2d2475f37d0df79f8477fd3f58395f), [`36a459d`](https://github.com/vertz-dev/vertz/commit/36a459d191d732370cb4020533c7f8494622f1b5), [`303e119`](https://github.com/vertz-dev/vertz/commit/303e119c194bed3b532ce1842ed5293bcf974818)]:
  - @vertz/ui@0.2.72
  - @vertz/db@0.2.72
  - @vertz/ui-auth@0.2.20
  - @vertz/schema@0.2.72
  - @vertz/ui-server@0.2.72
  - @vertz/cli@0.2.72
  - @vertz/cloudflare@0.2.72
  - @vertz/errors@0.2.72
  - @vertz/fetch@0.2.72
  - @vertz/server@0.2.72
  - @vertz/testing@0.2.72
  - @vertz/tui@0.2.72
  - @vertz/ui-primitives@0.2.72

## 0.2.71

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.71
  - @vertz/cloudflare@0.2.71
  - @vertz/db@0.2.71
  - @vertz/errors@0.2.71
  - @vertz/fetch@0.2.71
  - @vertz/schema@0.2.71
  - @vertz/server@0.2.71
  - @vertz/testing@0.2.71
  - @vertz/tui@0.2.71
  - @vertz/ui@0.2.71
  - @vertz/ui-primitives@0.2.71
  - @vertz/ui-server@0.2.71
  - @vertz/ui-auth@0.2.19

## 0.2.70

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.70
  - @vertz/cloudflare@0.2.70
  - @vertz/db@0.2.70
  - @vertz/errors@0.2.70
  - @vertz/fetch@0.2.70
  - @vertz/schema@0.2.70
  - @vertz/server@0.2.70
  - @vertz/testing@0.2.70
  - @vertz/tui@0.2.70
  - @vertz/ui@0.2.70
  - @vertz/ui-primitives@0.2.70
  - @vertz/ui-server@0.2.70
  - @vertz/ui-auth@0.2.19

## 0.2.69

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.69
  - @vertz/cloudflare@0.2.69
  - @vertz/db@0.2.69
  - @vertz/errors@0.2.69
  - @vertz/fetch@0.2.69
  - @vertz/schema@0.2.69
  - @vertz/server@0.2.69
  - @vertz/testing@0.2.69
  - @vertz/tui@0.2.69
  - @vertz/ui@0.2.69
  - @vertz/ui-primitives@0.2.69
  - @vertz/ui-server@0.2.69
  - @vertz/ui-auth@0.2.19

## 0.2.68

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.68
  - @vertz/cloudflare@0.2.68
  - @vertz/db@0.2.68
  - @vertz/errors@0.2.68
  - @vertz/fetch@0.2.68
  - @vertz/schema@0.2.68
  - @vertz/server@0.2.68
  - @vertz/testing@0.2.68
  - @vertz/tui@0.2.68
  - @vertz/ui@0.2.68
  - @vertz/ui-primitives@0.2.68
  - @vertz/ui-server@0.2.68
  - @vertz/ui-auth@0.2.19

## 0.2.67

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.67
  - @vertz/cloudflare@0.2.67
  - @vertz/db@0.2.67
  - @vertz/errors@0.2.67
  - @vertz/fetch@0.2.67
  - @vertz/schema@0.2.67
  - @vertz/server@0.2.67
  - @vertz/testing@0.2.67
  - @vertz/tui@0.2.67
  - @vertz/ui@0.2.67
  - @vertz/ui-primitives@0.2.67
  - @vertz/ui-server@0.2.67
  - @vertz/ui-auth@0.2.19

## 0.2.66

### Patch Changes

- Updated dependencies [[`cc998eb`](https://github.com/vertz-dev/vertz/commit/cc998eb9a37a25335764b1250418c0727f49778a)]:
  - @vertz/cli@0.2.66
  - @vertz/ui-server@0.2.66
  - @vertz/cloudflare@0.2.66
  - @vertz/db@0.2.66
  - @vertz/errors@0.2.66
  - @vertz/fetch@0.2.66
  - @vertz/schema@0.2.66
  - @vertz/server@0.2.66
  - @vertz/testing@0.2.66
  - @vertz/tui@0.2.66
  - @vertz/ui@0.2.66
  - @vertz/ui-primitives@0.2.66
  - @vertz/ui-auth@0.2.19

## 0.2.65

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.65
  - @vertz/cloudflare@0.2.65
  - @vertz/db@0.2.65
  - @vertz/errors@0.2.65
  - @vertz/fetch@0.2.65
  - @vertz/schema@0.2.65
  - @vertz/server@0.2.65
  - @vertz/testing@0.2.65
  - @vertz/tui@0.2.65
  - @vertz/ui@0.2.65
  - @vertz/ui-primitives@0.2.65
  - @vertz/ui-server@0.2.65
  - @vertz/ui-auth@0.2.19

## 0.2.64

### Patch Changes

- Updated dependencies [[`840ace1`](https://github.com/vertz-dev/vertz/commit/840ace1f1c4a203e572394f322ee9b5c428537fa)]:
  - @vertz/ui@0.2.64
  - @vertz/cli@0.2.64
  - @vertz/cloudflare@0.2.64
  - @vertz/db@0.2.64
  - @vertz/errors@0.2.64
  - @vertz/fetch@0.2.64
  - @vertz/schema@0.2.64
  - @vertz/server@0.2.64
  - @vertz/testing@0.2.64
  - @vertz/tui@0.2.64
  - @vertz/ui-primitives@0.2.64
  - @vertz/ui-server@0.2.64
  - @vertz/ui-auth@0.2.19

## 0.2.63

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.63
  - @vertz/cloudflare@0.2.63
  - @vertz/db@0.2.63
  - @vertz/errors@0.2.63
  - @vertz/fetch@0.2.63
  - @vertz/schema@0.2.63
  - @vertz/server@0.2.63
  - @vertz/testing@0.2.63
  - @vertz/tui@0.2.63
  - @vertz/ui@0.2.63
  - @vertz/ui-primitives@0.2.63
  - @vertz/ui-server@0.2.63
  - @vertz/ui-auth@0.2.19

## 0.2.62

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.62
  - @vertz/cloudflare@0.2.62
  - @vertz/db@0.2.62
  - @vertz/errors@0.2.62
  - @vertz/fetch@0.2.62
  - @vertz/schema@0.2.62
  - @vertz/server@0.2.62
  - @vertz/testing@0.2.62
  - @vertz/tui@0.2.62
  - @vertz/ui@0.2.62
  - @vertz/ui-primitives@0.2.62
  - @vertz/ui-server@0.2.62
  - @vertz/ui-auth@0.2.19

## 0.2.61

### Patch Changes

- Updated dependencies [[`7e2cbb5`](https://github.com/vertz-dev/vertz/commit/7e2cbb5fb742ce8bd0f5fac7c2e46a2e43b0b8ef), [`5d06b58`](https://github.com/vertz-dev/vertz/commit/5d06b58201a3f51bac591c78532727cd694e0483), [`6889e4d`](https://github.com/vertz-dev/vertz/commit/6889e4df58deca0e2cb44067bc5d070eba9e431b)]:
  - @vertz/ui@0.2.61
  - @vertz/ui-primitives@0.2.61
  - @vertz/cli@0.2.61
  - @vertz/server@0.2.61
  - @vertz/testing@0.2.61
  - @vertz/db@0.2.61
  - @vertz/cloudflare@0.2.61
  - @vertz/errors@0.2.61
  - @vertz/fetch@0.2.61
  - @vertz/schema@0.2.61
  - @vertz/tui@0.2.61
  - @vertz/ui-server@0.2.61
  - @vertz/ui-auth@0.2.19

## 0.2.60

### Patch Changes

- Updated dependencies [[`8cc3a59`](https://github.com/vertz-dev/vertz/commit/8cc3a5994b11bbcbd2544238787516e8f293efc9)]:
  - @vertz/server@0.2.60
  - @vertz/cli@0.2.60
  - @vertz/cloudflare@0.2.60
  - @vertz/db@0.2.60
  - @vertz/errors@0.2.60
  - @vertz/fetch@0.2.60
  - @vertz/schema@0.2.60
  - @vertz/testing@0.2.60
  - @vertz/tui@0.2.60
  - @vertz/ui@0.2.60
  - @vertz/ui-primitives@0.2.60
  - @vertz/ui-server@0.2.60
  - @vertz/ui-auth@0.2.19

## 0.2.59

### Patch Changes

- Updated dependencies [[`6a6282b`](https://github.com/vertz-dev/vertz/commit/6a6282b3525f850fe0db6d11308dcd4801f89bb3)]:
  - @vertz/ui-primitives@0.2.59
  - @vertz/ui@0.2.59
  - @vertz/cli@0.2.59
  - @vertz/cloudflare@0.2.59
  - @vertz/db@0.2.59
  - @vertz/errors@0.2.59
  - @vertz/fetch@0.2.59
  - @vertz/schema@0.2.59
  - @vertz/server@0.2.59
  - @vertz/testing@0.2.59
  - @vertz/tui@0.2.59
  - @vertz/ui-server@0.2.59
  - @vertz/ui-auth@0.2.19

## 0.2.58

### Patch Changes

- Updated dependencies [[`066bf9f`](https://github.com/vertz-dev/vertz/commit/066bf9f0be12865570c13414d595fd6dc77c1761), [`4ccb5db`](https://github.com/vertz-dev/vertz/commit/4ccb5db72f7b14f9cb3d50bff77dc26a34c8bd53)]:
  - @vertz/ui@0.2.58
  - @vertz/cli@0.2.58
  - @vertz/cloudflare@0.2.58
  - @vertz/db@0.2.58
  - @vertz/errors@0.2.58
  - @vertz/fetch@0.2.58
  - @vertz/schema@0.2.58
  - @vertz/server@0.2.58
  - @vertz/testing@0.2.58
  - @vertz/tui@0.2.58
  - @vertz/ui-primitives@0.2.58
  - @vertz/ui-server@0.2.58
  - @vertz/ui-auth@0.2.19

## 0.2.57

### Patch Changes

- Updated dependencies [[`f9ac074`](https://github.com/vertz-dev/vertz/commit/f9ac0740448bbcece50886a387184898da625933)]:
  - @vertz/ui@0.2.57
  - @vertz/ui-server@0.2.57
  - @vertz/cli@0.2.57
  - @vertz/cloudflare@0.2.57
  - @vertz/db@0.2.57
  - @vertz/errors@0.2.57
  - @vertz/fetch@0.2.57
  - @vertz/schema@0.2.57
  - @vertz/server@0.2.57
  - @vertz/testing@0.2.57
  - @vertz/tui@0.2.57
  - @vertz/ui-primitives@0.2.57
  - @vertz/ui-auth@0.2.19

## 0.2.56

### Patch Changes

- Updated dependencies [[`52ebef6`](https://github.com/vertz-dev/vertz/commit/52ebef61c623f77becfde5bef8115a32daf027a6)]:
  - @vertz/ui-primitives@0.2.56
  - @vertz/ui-server@0.2.56
  - @vertz/cli@0.2.56
  - @vertz/cloudflare@0.2.56
  - @vertz/db@0.2.56
  - @vertz/errors@0.2.56
  - @vertz/fetch@0.2.56
  - @vertz/schema@0.2.56
  - @vertz/server@0.2.56
  - @vertz/testing@0.2.56
  - @vertz/tui@0.2.56
  - @vertz/ui@0.2.56
  - @vertz/ui-auth@0.2.19

## 0.2.55

### Patch Changes

- Updated dependencies [[`4a9d4e4`](https://github.com/vertz-dev/vertz/commit/4a9d4e46590278474abc65af298fdd10a84c9fd1)]:
  - @vertz/testing@0.2.55
  - @vertz/cli@0.2.55
  - @vertz/cloudflare@0.2.55
  - @vertz/db@0.2.55
  - @vertz/errors@0.2.55
  - @vertz/fetch@0.2.55
  - @vertz/schema@0.2.55
  - @vertz/server@0.2.55
  - @vertz/tui@0.2.55
  - @vertz/ui@0.2.55
  - @vertz/ui-primitives@0.2.55
  - @vertz/ui-server@0.2.55

## 0.2.54

### Patch Changes

- Updated dependencies [[`d4dcd0c`](https://github.com/vertz-dev/vertz/commit/d4dcd0cf5e7b0dc98703f4da6c96d03ccde6e167)]:
  - @vertz/cli@0.2.54
  - @vertz/cloudflare@0.2.54
  - @vertz/db@0.2.54
  - @vertz/errors@0.2.54
  - @vertz/fetch@0.2.54
  - @vertz/schema@0.2.54
  - @vertz/server@0.2.54
  - @vertz/testing@0.2.54
  - @vertz/tui@0.2.54
  - @vertz/ui@0.2.54
  - @vertz/ui-primitives@0.2.54
  - @vertz/ui-server@0.2.54

## 0.2.53

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.53
  - @vertz/cloudflare@0.2.53
  - @vertz/db@0.2.53
  - @vertz/errors@0.2.53
  - @vertz/fetch@0.2.53
  - @vertz/schema@0.2.53
  - @vertz/server@0.2.53
  - @vertz/testing@0.2.53
  - @vertz/tui@0.2.53
  - @vertz/ui@0.2.53
  - @vertz/ui-primitives@0.2.53
  - @vertz/ui-server@0.2.53

## 0.2.52

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.52
  - @vertz/cloudflare@0.2.52
  - @vertz/db@0.2.52
  - @vertz/errors@0.2.52
  - @vertz/fetch@0.2.52
  - @vertz/schema@0.2.52
  - @vertz/server@0.2.52
  - @vertz/testing@0.2.52
  - @vertz/tui@0.2.52
  - @vertz/ui@0.2.52
  - @vertz/ui-primitives@0.2.52
  - @vertz/ui-server@0.2.52

## 0.2.51

### Patch Changes

- Updated dependencies []:
  - @vertz/cli@0.2.51
  - @vertz/cloudflare@0.2.51
  - @vertz/db@0.2.51
  - @vertz/errors@0.2.51
  - @vertz/fetch@0.2.51
  - @vertz/schema@0.2.51
  - @vertz/server@0.2.51
  - @vertz/testing@0.2.51
  - @vertz/tui@0.2.51
  - @vertz/ui@0.2.51
  - @vertz/ui-primitives@0.2.51
  - @vertz/ui-server@0.2.51

## 0.2.50

### Patch Changes

- Updated dependencies [[`37247bd`](https://github.com/vertz-dev/vertz/commit/37247bd6b07b4cf1ca3ca897b67b3cfccf525e53), [`5ab022d`](https://github.com/vertz-dev/vertz/commit/5ab022d712d2bf297e5ecec9907045b5fe7154ec)]:
  - @vertz/server@0.2.50
  - @vertz/db@0.2.50
  - @vertz/cli@0.2.50
  - @vertz/cloudflare@0.2.50
  - @vertz/errors@0.2.50
  - @vertz/fetch@0.2.50
  - @vertz/schema@0.2.50
  - @vertz/testing@0.2.50
  - @vertz/tui@0.2.50
  - @vertz/ui@0.2.50
  - @vertz/ui-primitives@0.2.50
  - @vertz/ui-server@0.2.50

## 0.2.49

### Patch Changes

- Updated dependencies [[`3eacdf7`](https://github.com/vertz-dev/vertz/commit/3eacdf7281ef3bace92abf0d3eddd06f8cbbf32a)]:
  - @vertz/db@0.2.49
  - @vertz/cli@0.2.49
  - @vertz/cloudflare@0.2.49
  - @vertz/errors@0.2.49
  - @vertz/fetch@0.2.49
  - @vertz/schema@0.2.49
  - @vertz/server@0.2.49
  - @vertz/testing@0.2.49
  - @vertz/tui@0.2.49
  - @vertz/ui@0.2.49
  - @vertz/ui-primitives@0.2.49
  - @vertz/ui-server@0.2.49

## 0.2.48

### Patch Changes

- Updated dependencies [[`fcf3524`](https://github.com/vertz-dev/vertz/commit/fcf352437f504c4e67b6ce231ebceeb1476c014f), [`9fd72d7`](https://github.com/vertz-dev/vertz/commit/9fd72d7b11e0d4890556d89ef29d1a6e050619b1), [`5d23ced`](https://github.com/vertz-dev/vertz/commit/5d23ced8c21e9cd6a3224e8baea78fedd86d1e1b), [`46397c6`](https://github.com/vertz-dev/vertz/commit/46397c67af30f5441cebdca616f3a1627111312d), [`e11ac56`](https://github.com/vertz-dev/vertz/commit/e11ac56ab9361259f0ca428f8f7cb8c9d287df6e), [`36b0f20`](https://github.com/vertz-dev/vertz/commit/36b0f2007822bc5c580d04a30d4ef1ecbee2146b)]:
  - @vertz/server@0.2.48
  - @vertz/db@0.2.48
  - @vertz/ui@0.2.48
  - @vertz/ui-primitives@0.2.48
  - @vertz/cli@0.2.48
  - @vertz/cloudflare@0.2.48
  - @vertz/errors@0.2.48
  - @vertz/fetch@0.2.48
  - @vertz/schema@0.2.48
  - @vertz/testing@0.2.48
  - @vertz/tui@0.2.48
  - @vertz/ui-server@0.2.48

## 0.2.47

### Patch Changes

- Updated dependencies [[`ca0007f`](https://github.com/vertz-dev/vertz/commit/ca0007f83b5be683fa1dfe4532a4d9ee846630d5)]:
  - @vertz/fetch@0.2.47
  - @vertz/cli@0.2.47
  - @vertz/cloudflare@0.2.47
  - @vertz/db@0.2.47
  - @vertz/errors@0.2.47
  - @vertz/schema@0.2.47
  - @vertz/server@0.2.47
  - @vertz/testing@0.2.47
  - @vertz/tui@0.2.47
  - @vertz/ui@0.2.47
  - @vertz/ui-primitives@0.2.47
  - @vertz/ui-server@0.2.47

## 0.2.46

### Patch Changes

- Updated dependencies [[`d029bfc`](https://github.com/vertz-dev/vertz/commit/d029bfcef05d9226f6740b5854827904144dc7ba)]:
  - @vertz/server@0.2.46
  - @vertz/ui-server@0.2.46
  - @vertz/cloudflare@0.2.46
  - @vertz/cli@0.2.46
  - @vertz/db@0.2.46
  - @vertz/errors@0.2.46
  - @vertz/fetch@0.2.46
  - @vertz/schema@0.2.46
  - @vertz/testing@0.2.46
  - @vertz/tui@0.2.46
  - @vertz/ui@0.2.46
  - @vertz/ui-primitives@0.2.46

## 0.2.45

### Patch Changes

- Updated dependencies [[`57c5b6f`](https://github.com/vertz-dev/vertz/commit/57c5b6ffe2f79fa374384567ad2e48897dbd5482)]:
  - @vertz/ui-server@0.2.45
  - @vertz/cloudflare@0.2.45
  - @vertz/db@0.2.45
  - @vertz/errors@0.2.45
  - @vertz/fetch@0.2.45
  - @vertz/schema@0.2.45
  - @vertz/server@0.2.45
  - @vertz/testing@0.2.45
  - @vertz/tui@0.2.45
  - @vertz/ui@0.2.45
  - @vertz/ui-primitives@0.2.45

## 0.2.44

### Patch Changes

- Updated dependencies [[`8cdfc4c`](https://github.com/vertz-dev/vertz/commit/8cdfc4c136b2e570e68d5e5af99bcf0ec3420c35)]:
  - @vertz/fetch@0.2.44
  - @vertz/cloudflare@0.2.44
  - @vertz/db@0.2.44
  - @vertz/errors@0.2.44
  - @vertz/schema@0.2.44
  - @vertz/server@0.2.44
  - @vertz/testing@0.2.44
  - @vertz/tui@0.2.44
  - @vertz/ui@0.2.44
  - @vertz/ui-primitives@0.2.44
  - @vertz/ui-server@0.2.44

## 0.2.43

### Patch Changes

- Updated dependencies [[`d9380cc`](https://github.com/vertz-dev/vertz/commit/d9380cc4b09a98f83df1213b4c380f2984a53579)]:
  - @vertz/ui-server@0.2.43
  - @vertz/cloudflare@0.2.43
  - @vertz/db@0.2.43
  - @vertz/errors@0.2.43
  - @vertz/fetch@0.2.43
  - @vertz/schema@0.2.43
  - @vertz/server@0.2.43
  - @vertz/testing@0.2.43
  - @vertz/tui@0.2.43
  - @vertz/ui@0.2.43
  - @vertz/ui-primitives@0.2.43

## 0.2.42

### Patch Changes

- [#2182](https://github.com/vertz-dev/vertz/pull/2182) [`6e3fb13`](https://github.com/vertz-dev/vertz/commit/6e3fb1346d6a0bf5ca2d4a5bb9d5680a85e9ead1) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Remove @vertz/ui-compiler package — all compilation now uses the native Rust compiler exclusively via @vertz/ui-server

- Updated dependencies [[`aca62b0`](https://github.com/vertz-dev/vertz/commit/aca62b09d42330cd81a106b65082b3e17fba7c91), [`caaee34`](https://github.com/vertz-dev/vertz/commit/caaee3414f28d055b3065dc2d4ef67c9e3856ab9), [`1eeec6c`](https://github.com/vertz-dev/vertz/commit/1eeec6c95c0ced4d869995dbdce205c3bde92a25), [`3817268`](https://github.com/vertz-dev/vertz/commit/381726859926747bb460433e629a52d5277cb3ad), [`6e3fb13`](https://github.com/vertz-dev/vertz/commit/6e3fb1346d6a0bf5ca2d4a5bb9d5680a85e9ead1)]:
  - @vertz/ui-server@0.2.42
  - @vertz/ui@0.2.42
  - @vertz/ui-primitives@0.2.42
  - @vertz/server@0.2.42
  - @vertz/cloudflare@0.2.42
  - @vertz/db@0.2.42
  - @vertz/errors@0.2.42
  - @vertz/fetch@0.2.42
  - @vertz/schema@0.2.42
  - @vertz/testing@0.2.42
  - @vertz/tui@0.2.42

## 0.2.41

### Patch Changes

- Updated dependencies [[`7f837fc`](https://github.com/vertz-dev/vertz/commit/7f837fc10a0acd4ad77bfc4bcaf733700c8a4f8b), [`54d9ab0`](https://github.com/vertz-dev/vertz/commit/54d9ab09dd200700eee78880a200e1fecec057f6)]:
  - @vertz/ui@0.2.41
  - @vertz/ui-server@0.2.41
  - @vertz/server@0.2.41
  - @vertz/cloudflare@0.2.41
  - @vertz/db@0.2.41
  - @vertz/errors@0.2.41
  - @vertz/fetch@0.2.41
  - @vertz/schema@0.2.41
  - @vertz/testing@0.2.41
  - @vertz/tui@0.2.41
  - @vertz/ui-compiler@0.2.41
  - @vertz/ui-primitives@0.2.41

## 0.2.40

### Patch Changes

- Updated dependencies [[`bee011e`](https://github.com/vertz-dev/vertz/commit/bee011e47661b31152ad3dfc589fd45eda2f3e44), [`f523a42`](https://github.com/vertz-dev/vertz/commit/f523a4282996d72c17be9f2a674a34a244455cba), [`7c89bf1`](https://github.com/vertz-dev/vertz/commit/7c89bf196ff00ce8d17744f43a40f2dadfb5d989)]:
  - @vertz/ui-server@0.2.40
  - @vertz/ui-compiler@0.2.40
  - @vertz/ui@0.2.40
  - @vertz/ui-primitives@0.2.40
  - @vertz/cloudflare@0.2.40
  - @vertz/db@0.2.40
  - @vertz/errors@0.2.40
  - @vertz/fetch@0.2.40
  - @vertz/schema@0.2.40
  - @vertz/server@0.2.40
  - @vertz/testing@0.2.40
  - @vertz/tui@0.2.40

## 0.2.39

### Patch Changes

- Updated dependencies [[`7bf733f`](https://github.com/vertz-dev/vertz/commit/7bf733fec92424d08a08dafe3b4c4a5984f084b0), [`a948ef1`](https://github.com/vertz-dev/vertz/commit/a948ef160c244fb2e42cd53e7190b8bf6a96f9db), [`987a9b9`](https://github.com/vertz-dev/vertz/commit/987a9b9412d61fa3be3387373cc39c87a47676c5), [`883b9fc`](https://github.com/vertz-dev/vertz/commit/883b9fc46177bd63d62d4b9da19f7c1bae2d26a2)]:
  - @vertz/server@0.2.39
  - @vertz/ui@0.2.39
  - @vertz/cloudflare@0.2.39
  - @vertz/db@0.2.39
  - @vertz/errors@0.2.39
  - @vertz/fetch@0.2.39
  - @vertz/schema@0.2.39
  - @vertz/testing@0.2.39
  - @vertz/tui@0.2.39
  - @vertz/ui-compiler@0.2.39
  - @vertz/ui-primitives@0.2.39
  - @vertz/ui-server@0.2.39

## 0.2.38

### Patch Changes

- Updated dependencies [[`93aa341`](https://github.com/vertz-dev/vertz/commit/93aa34166ad4934ec5c7e45fd7d7327e0843d174), [`37fc3c1`](https://github.com/vertz-dev/vertz/commit/37fc3c133be037ec139d93b6e9894ccad5bfac15), [`20344c0`](https://github.com/vertz-dev/vertz/commit/20344c0a7df8260ce98034bd0e2de73ef11ecfcd)]:
  - @vertz/ui-compiler@0.2.38
  - @vertz/ui-server@0.2.38
  - @vertz/server@0.2.38
  - @vertz/ui@0.2.38
  - @vertz/cloudflare@0.2.38
  - @vertz/db@0.2.38
  - @vertz/errors@0.2.38
  - @vertz/fetch@0.2.38
  - @vertz/schema@0.2.38
  - @vertz/testing@0.2.38
  - @vertz/tui@0.2.38
  - @vertz/ui-primitives@0.2.38

## 0.2.37

### Patch Changes

- Updated dependencies [[`12231be`](https://github.com/vertz-dev/vertz/commit/12231be46d322526be6d8b6752911d88f025e4d0)]:
  - @vertz/ui@0.2.37
  - @vertz/cloudflare@0.2.37
  - @vertz/db@0.2.37
  - @vertz/errors@0.2.37
  - @vertz/fetch@0.2.37
  - @vertz/schema@0.2.37
  - @vertz/server@0.2.37
  - @vertz/testing@0.2.37
  - @vertz/tui@0.2.37
  - @vertz/ui-compiler@0.2.37
  - @vertz/ui-primitives@0.2.37
  - @vertz/ui-server@0.2.37

## 0.2.36

### Patch Changes

- Updated dependencies [[`0e655d6`](https://github.com/vertz-dev/vertz/commit/0e655d60183badb73103feffbc70c34f6b442e6c), [`94a3244`](https://github.com/vertz-dev/vertz/commit/94a32446298cc6d8b76849abec315e980d5a4341), [`9281153`](https://github.com/vertz-dev/vertz/commit/9281153c407654e4cf26c5c41af3274128301e3e), [`ae4859c`](https://github.com/vertz-dev/vertz/commit/ae4859c5b836b083fd563189521ccc6c4be5ffe8)]:
  - @vertz/ui-server@0.2.36
  - @vertz/ui@0.2.36
  - @vertz/cloudflare@0.2.36
  - @vertz/db@0.2.36
  - @vertz/errors@0.2.36
  - @vertz/fetch@0.2.36
  - @vertz/schema@0.2.36
  - @vertz/server@0.2.36
  - @vertz/testing@0.2.36
  - @vertz/tui@0.2.36
  - @vertz/ui-compiler@0.2.36
  - @vertz/ui-primitives@0.2.36

## 0.2.35

### Patch Changes

- Updated dependencies [[`bb784d0`](https://github.com/vertz-dev/vertz/commit/bb784d052fe4abf27f5f499923de0a1f20a06c1b), [`5a80932`](https://github.com/vertz-dev/vertz/commit/5a8093299d96eefd00f0208af61eeb37aef28014)]:
  - @vertz/ui-compiler@0.2.35
  - @vertz/ui-server@0.2.35
  - @vertz/ui@0.2.35
  - @vertz/cloudflare@0.2.35
  - @vertz/db@0.2.35
  - @vertz/errors@0.2.35
  - @vertz/fetch@0.2.35
  - @vertz/schema@0.2.35
  - @vertz/server@0.2.35
  - @vertz/testing@0.2.35
  - @vertz/tui@0.2.35
  - @vertz/ui-primitives@0.2.35

## 0.2.34

### Patch Changes

- Updated dependencies [[`8076db5`](https://github.com/vertz-dev/vertz/commit/8076db590be9a593321d6de4cad6590d41e3c83c), [`3399191`](https://github.com/vertz-dev/vertz/commit/339919192bd95b5d212abf7f6d3746101c8d5422)]:
  - @vertz/ui-compiler@0.2.34
  - @vertz/ui@0.2.34
  - @vertz/cloudflare@0.2.34
  - @vertz/db@0.2.34
  - @vertz/errors@0.2.34
  - @vertz/fetch@0.2.34
  - @vertz/schema@0.2.34
  - @vertz/server@0.2.34
  - @vertz/testing@0.2.34
  - @vertz/tui@0.2.34
  - @vertz/ui-primitives@0.2.34
  - @vertz/ui-server@0.2.34

## 0.2.33

### Patch Changes

- Updated dependencies [[`37fb6dc`](https://github.com/vertz-dev/vertz/commit/37fb6dcb125c561ec0113a1ee9314426fa50255e)]:
  - @vertz/ui-compiler@0.2.33
  - @vertz/cloudflare@0.2.33
  - @vertz/db@0.2.33
  - @vertz/errors@0.2.33
  - @vertz/fetch@0.2.33
  - @vertz/schema@0.2.33
  - @vertz/server@0.2.33
  - @vertz/testing@0.2.33
  - @vertz/tui@0.2.33
  - @vertz/ui@0.2.33
  - @vertz/ui-primitives@0.2.33
  - @vertz/ui-server@0.2.33

## 0.2.32

### Patch Changes

- Updated dependencies [[`ce47098`](https://github.com/vertz-dev/vertz/commit/ce47098edb664d7a005dbdca881efbe63fb4dda2), [`ca59e8b`](https://github.com/vertz-dev/vertz/commit/ca59e8b824806cc222521677abbdcbb753347969)]:
  - @vertz/ui-server@0.2.32
  - @vertz/ui-compiler@0.2.32
  - @vertz/ui@0.2.32
  - @vertz/cloudflare@0.2.32
  - @vertz/db@0.2.32
  - @vertz/errors@0.2.32
  - @vertz/fetch@0.2.32
  - @vertz/schema@0.2.32
  - @vertz/server@0.2.32
  - @vertz/testing@0.2.32
  - @vertz/tui@0.2.32
  - @vertz/ui-primitives@0.2.32

## 0.2.31

### Patch Changes

- Updated dependencies [[`75ed113`](https://github.com/vertz-dev/vertz/commit/75ed113c54cf7fdf0d928a300f71fadd58e27ebe), [`86b1b76`](https://github.com/vertz-dev/vertz/commit/86b1b763b3b7598be442c04afe94acae0b5603c2)]:
  - @vertz/db@0.2.31
  - @vertz/ui-server@0.2.31
  - @vertz/cloudflare@0.2.31
  - @vertz/errors@0.2.31
  - @vertz/fetch@0.2.31
  - @vertz/schema@0.2.31
  - @vertz/server@0.2.31
  - @vertz/testing@0.2.31
  - @vertz/tui@0.2.31
  - @vertz/ui@0.2.31
  - @vertz/ui-compiler@0.2.31
  - @vertz/ui-primitives@0.2.31

## 0.2.30

### Patch Changes

- Updated dependencies [[`3bf1c88`](https://github.com/vertz-dev/vertz/commit/3bf1c882c258ba9989feac2b27d00809af1d6415), [`0ba086d`](https://github.com/vertz-dev/vertz/commit/0ba086d9bca13cac9e0a27a1cbd199c8b5ca6a07), [`126bff9`](https://github.com/vertz-dev/vertz/commit/126bff96c0b09b5ab954ca7130857fbca165327e), [`1d36182`](https://github.com/vertz-dev/vertz/commit/1d36182b0678378d50d9a063d6471a9114712b6a)]:
  - @vertz/ui-compiler@0.2.30
  - @vertz/ui@0.2.30
  - @vertz/db@0.2.30
  - @vertz/cloudflare@0.2.30
  - @vertz/errors@0.2.30
  - @vertz/fetch@0.2.30
  - @vertz/schema@0.2.30
  - @vertz/server@0.2.30
  - @vertz/testing@0.2.30
  - @vertz/tui@0.2.30
  - @vertz/ui-primitives@0.2.30
  - @vertz/ui-server@0.2.30

## 0.2.29

### Patch Changes

- Updated dependencies [[`0cc2ec8`](https://github.com/vertz-dev/vertz/commit/0cc2ec873c876d9549d0959b7614d823818a8fd9), [`04c9578`](https://github.com/vertz-dev/vertz/commit/04c95786538a722d987fe190f0c0efc4f82cfdce), [`7771170`](https://github.com/vertz-dev/vertz/commit/777117093d783aaeecc905ec65c4c85363746494), [`6829e22`](https://github.com/vertz-dev/vertz/commit/6829e2241b7e0f776b093f9a7e408d927f8cd627), [`a5a3d78`](https://github.com/vertz-dev/vertz/commit/a5a3d7880cb18dc09c10ea061308188c3560e0f6), [`d195e05`](https://github.com/vertz-dev/vertz/commit/d195e05e2abc759967ef1c82039297e651bd06ed)]:
  - @vertz/server@0.2.29
  - @vertz/ui@0.2.29
  - @vertz/ui-compiler@0.2.29
  - @vertz/db@0.2.29
  - @vertz/testing@0.2.29
  - @vertz/cloudflare@0.2.29
  - @vertz/errors@0.2.29
  - @vertz/fetch@0.2.29
  - @vertz/schema@0.2.29
  - @vertz/tui@0.2.29
  - @vertz/ui-primitives@0.2.29
  - @vertz/ui-server@0.2.29

## 0.2.28

### Patch Changes

- Updated dependencies [[`a5ac6e1`](https://github.com/vertz-dev/vertz/commit/a5ac6e19f5642e3981c0bb96ae8de8bf574c60dc)]:
  - @vertz/ui-compiler@0.2.28
  - @vertz/cloudflare@0.2.28
  - @vertz/db@0.2.28
  - @vertz/errors@0.2.28
  - @vertz/fetch@0.2.28
  - @vertz/schema@0.2.28
  - @vertz/server@0.2.28
  - @vertz/testing@0.2.28
  - @vertz/tui@0.2.28
  - @vertz/ui@0.2.28
  - @vertz/ui-primitives@0.2.28
  - @vertz/ui-server@0.2.28

## 0.2.27

### Patch Changes

- Updated dependencies [[`73c2d0d`](https://github.com/vertz-dev/vertz/commit/73c2d0db2f9cdab495ade4ee5815e071f8411587), [`6acb2f3`](https://github.com/vertz-dev/vertz/commit/6acb2f3af3e7ac0fe41aec7dff6913eb8311921d), [`c40f504`](https://github.com/vertz-dev/vertz/commit/c40f5048e8ec551318f8daf4b98349c590c11553), [`aa704de`](https://github.com/vertz-dev/vertz/commit/aa704de973e3f661e297d1a3cd2aef6cabdfd02c)]:
  - @vertz/db@0.2.27
  - @vertz/server@0.2.27
  - @vertz/ui-server@0.2.27
  - @vertz/cloudflare@0.2.27
  - @vertz/errors@0.2.27
  - @vertz/fetch@0.2.27
  - @vertz/schema@0.2.27
  - @vertz/testing@0.2.27
  - @vertz/tui@0.2.27
  - @vertz/ui@0.2.27
  - @vertz/ui-compiler@0.2.27
  - @vertz/ui-primitives@0.2.27

## 0.2.26

### Patch Changes

- Updated dependencies [[`8552f21`](https://github.com/vertz-dev/vertz/commit/8552f217350e2acb0caac26ac215a49736b07e55)]:
  - @vertz/ui@0.2.26
  - @vertz/cloudflare@0.2.26
  - @vertz/db@0.2.26
  - @vertz/errors@0.2.26
  - @vertz/fetch@0.2.26
  - @vertz/schema@0.2.26
  - @vertz/server@0.2.26
  - @vertz/testing@0.2.26
  - @vertz/tui@0.2.26
  - @vertz/ui-compiler@0.2.26
  - @vertz/ui-primitives@0.2.26
  - @vertz/ui-server@0.2.26

## 0.2.25

### Patch Changes

- Updated dependencies [[`04673a3`](https://github.com/vertz-dev/vertz/commit/04673a32a4849db08d80bb39caf801295fec9832), [`841c9ae`](https://github.com/vertz-dev/vertz/commit/841c9ae69b559d25ed443d3c5fa8e21b2fd174bf)]:
  - @vertz/ui@0.2.25
  - @vertz/ui-compiler@0.2.25
  - @vertz/cloudflare@0.2.25
  - @vertz/db@0.2.25
  - @vertz/errors@0.2.25
  - @vertz/fetch@0.2.25
  - @vertz/schema@0.2.25
  - @vertz/server@0.2.25
  - @vertz/testing@0.2.25
  - @vertz/tui@0.2.25
  - @vertz/ui-primitives@0.2.25
  - @vertz/ui-server@0.2.25

## 0.2.24

### Patch Changes

- Updated dependencies [[`15dbd75`](https://github.com/vertz-dev/vertz/commit/15dbd75e6e8f2fa5d96c28f498b0d3cac0603945), [`a73dd79`](https://github.com/vertz-dev/vertz/commit/a73dd792de1876513914b89ef896fc88243b4cc8), [`de3cb15`](https://github.com/vertz-dev/vertz/commit/de3cb15e9ecad1a4cec60cc21b6a9236fd4e6324), [`61cd174`](https://github.com/vertz-dev/vertz/commit/61cd174a6f54f756d019533089c65c02ef76900f), [`d58a100`](https://github.com/vertz-dev/vertz/commit/d58a100f18762189be4319b58a4b86f8a774ac95), [`0e33400`](https://github.com/vertz-dev/vertz/commit/0e33400d96a9f778f3b936124d7544804f731db9), [`e24615a`](https://github.com/vertz-dev/vertz/commit/e24615a8619ae84b993c18dbdca2671ca254f9bb), [`adea2f1`](https://github.com/vertz-dev/vertz/commit/adea2f15f306d09ecebc56fc1f3841ff4b14b2ba), [`99c90d9`](https://github.com/vertz-dev/vertz/commit/99c90d9d9176722d60d998a5a8d1eeaf4146c8de)]:
  - @vertz/server@0.2.24
  - @vertz/ui-primitives@0.2.24
  - @vertz/ui@0.2.24
  - @vertz/ui-server@0.2.24
  - @vertz/ui-compiler@0.2.24
  - @vertz/fetch@0.2.24
  - @vertz/cloudflare@0.2.24
  - @vertz/db@0.2.24
  - @vertz/errors@0.2.24
  - @vertz/schema@0.2.24
  - @vertz/testing@0.2.24
  - @vertz/tui@0.2.24

## 0.2.23

### Patch Changes

- Updated dependencies [[`eb1e2d6`](https://github.com/vertz-dev/vertz/commit/eb1e2d6df1923c2fd7525c58281bb1b13e52750a), [`18b300a`](https://github.com/vertz-dev/vertz/commit/18b300adadcdea445ab708b10c2600489e865f52), [`bcd80af`](https://github.com/vertz-dev/vertz/commit/bcd80af9ca0007a8a21805a6cfa832aa983edb14), [`f609e2d`](https://github.com/vertz-dev/vertz/commit/f609e2d93773f4b11d3b981e8a50af643abbf0c4), [`173e9cb`](https://github.com/vertz-dev/vertz/commit/173e9cb0fc08e00f618eeedde1101b760c6de4b2), [`10f6309`](https://github.com/vertz-dev/vertz/commit/10f6309790bff69c7a1a0ab92e50f78f34b129c3), [`e57868e`](https://github.com/vertz-dev/vertz/commit/e57868ee9097c53722237b3d2cf5bee1ffff085b), [`1709f6d`](https://github.com/vertz-dev/vertz/commit/1709f6d933f04600d1b959b51660f2f8f33805d8), [`1e26cca`](https://github.com/vertz-dev/vertz/commit/1e26cca7eca00291633a2fa6257fc80a1f409b60), [`83c3a67`](https://github.com/vertz-dev/vertz/commit/83c3a67ca7de53a7c79fb650250b33b0ed05329f), [`82055ae`](https://github.com/vertz-dev/vertz/commit/82055aefc19e4c3a115152f2e7157389486e792e), [`e085298`](https://github.com/vertz-dev/vertz/commit/e085298955cdc027e1db6117c83912b9fc0cb0b0), [`4ff38bb`](https://github.com/vertz-dev/vertz/commit/4ff38bbdb34204b6de388a09152a174b7e16406c), [`676e600`](https://github.com/vertz-dev/vertz/commit/676e60040f3b92ac85b04cb93f1da1f3266dcd72), [`a21f762`](https://github.com/vertz-dev/vertz/commit/a21f76239e5c4b112c7be9a4ebea8327c3d2230b), [`7c146e6`](https://github.com/vertz-dev/vertz/commit/7c146e695b642affeb39134beb0e1eb6475f20a8), [`9caf0bc`](https://github.com/vertz-dev/vertz/commit/9caf0bce30d59cd284dbf9687ee2c79765bbb563), [`14e032c`](https://github.com/vertz-dev/vertz/commit/14e032c00a2af9a6c3d7f53bce548343990ac953), [`b1ae03f`](https://github.com/vertz-dev/vertz/commit/b1ae03fb1fe1b86bf4120ba63ec4e978a6193395)]:
  - @vertz/ui-compiler@0.2.23
  - @vertz/ui-primitives@0.2.23
  - @vertz/cloudflare@0.2.23
  - @vertz/ui@0.2.23
  - @vertz/server@0.2.23
  - @vertz/ui-server@0.2.23
  - @vertz/db@0.2.23
  - @vertz/errors@0.2.23
  - @vertz/fetch@0.2.23
  - @vertz/schema@0.2.23
  - @vertz/testing@0.2.23
  - @vertz/tui@0.2.23

## 0.2.22

### Patch Changes

- Updated dependencies [[`8ed55f6`](https://github.com/vertz-dev/vertz/commit/8ed55f6fc8aa691758606fe044a8b1d74b7bb9bc), [`59a7f9b`](https://github.com/vertz-dev/vertz/commit/59a7f9bf484c14288b0ca10e0f96c015f3d928bc), [`5d64812`](https://github.com/vertz-dev/vertz/commit/5d6481233006f67c21375f3879fda600c86c0cdd), [`179829d`](https://github.com/vertz-dev/vertz/commit/179829d9df73097aead0d666a1b130c9a138573b), [`cd8b41b`](https://github.com/vertz-dev/vertz/commit/cd8b41bb9900f364cd562be9ae64b9644096881a), [`4c96794`](https://github.com/vertz-dev/vertz/commit/4c967943b0289542b0162556e299a309e4a86f1f), [`180ac91`](https://github.com/vertz-dev/vertz/commit/180ac91f4fbc562581136dd8256f67fcc724fa69), [`e248ac3`](https://github.com/vertz-dev/vertz/commit/e248ac37bb9639d213ad5326d70db08a59adb7ff), [`6d32565`](https://github.com/vertz-dev/vertz/commit/6d32565c2818f9235d02af14a616279f018d0ff5), [`2e99e39`](https://github.com/vertz-dev/vertz/commit/2e99e3943830d2e2e0b2b44a1b32d8641e63dbe3), [`fabfb87`](https://github.com/vertz-dev/vertz/commit/fabfb879cd93dbcedbae4490996e8ce9cedf9457), [`1c4916b`](https://github.com/vertz-dev/vertz/commit/1c4916b04eaaef0ee2e27eda1b73c36ae24e665e)]:
  - @vertz/ui-primitives@0.2.22
  - @vertz/ui@0.2.22
  - @vertz/db@0.2.22
  - @vertz/ui-compiler@0.2.22
  - @vertz/cloudflare@0.2.22
  - @vertz/errors@0.2.22
  - @vertz/fetch@0.2.22
  - @vertz/schema@0.2.22
  - @vertz/server@0.2.22
  - @vertz/testing@0.2.22
  - @vertz/tui@0.2.22
  - @vertz/ui-server@0.2.22

## 0.2.21

### Patch Changes

- Updated dependencies [[`f933062`](https://github.com/vertz-dev/vertz/commit/f93306200b0d994280b45ecd7c62a76d35e699e3), [`a16511c`](https://github.com/vertz-dev/vertz/commit/a16511cd78256fe86d0d69393dd923353d6f445a), [`796ef1a`](https://github.com/vertz-dev/vertz/commit/796ef1a9826f401c6d0b08f424d53609debda029), [`a5b9cbe`](https://github.com/vertz-dev/vertz/commit/a5b9cbe68202345ab09002f7e42c2a5be0c917bf), [`520444e`](https://github.com/vertz-dev/vertz/commit/520444e3bdbbf3140b75ed3754870166544b5f88), [`0704bbb`](https://github.com/vertz-dev/vertz/commit/0704bbbc5561e2e2a6a6e0fd0a5f6af343f5f178), [`786f057`](https://github.com/vertz-dev/vertz/commit/786f057d44a094c6685371706f22201c87ad26a1), [`67d1984`](https://github.com/vertz-dev/vertz/commit/67d19841241407eb8d8be7f2ddbb7e0a98ca6fe4), [`fa3d23c`](https://github.com/vertz-dev/vertz/commit/fa3d23ca2e92a4b734c4908ab274d8e75e45cbc0), [`646fc3f`](https://github.com/vertz-dev/vertz/commit/646fc3f82d21c79447a6560e40a08f8463709167), [`823e301`](https://github.com/vertz-dev/vertz/commit/823e3016dcb4487a7cdf9af61aea940566ffb21c), [`86d33bd`](https://github.com/vertz-dev/vertz/commit/86d33bd56934d62441b031fb72dd86687f0d0845), [`4390036`](https://github.com/vertz-dev/vertz/commit/4390036144176fab7aa869ddcde621eece6f904c), [`30737c7`](https://github.com/vertz-dev/vertz/commit/30737c73fcf844878b6b781f3b786fac39e6a7b5), [`6862ac1`](https://github.com/vertz-dev/vertz/commit/6862ac1559ddba889cc9f0190e5266a0e5f4145a), [`5eda52e`](https://github.com/vertz-dev/vertz/commit/5eda52e2a74966eb94dcca5af00cb1f1dd8c2fd7), [`0f7b4bc`](https://github.com/vertz-dev/vertz/commit/0f7b4bc228d6ebf294ab9b7a63087324f003cf86), [`a7e37c3`](https://github.com/vertz-dev/vertz/commit/a7e37c3dd29ac75183a085d34b0621d339f8402a), [`cda8b4b`](https://github.com/vertz-dev/vertz/commit/cda8b4b75a52eab1459b41adf686bbe90e5fcf97), [`6be7ce8`](https://github.com/vertz-dev/vertz/commit/6be7ce859300258b926fa7a608e2656952fea0c1), [`a897b19`](https://github.com/vertz-dev/vertz/commit/a897b19b36f0851e373f4dce31298c52c11328c7), [`301c401`](https://github.com/vertz-dev/vertz/commit/301c40192ddec0a306bba997a7f9e4ce4253aa95), [`4f5c101`](https://github.com/vertz-dev/vertz/commit/4f5c101424c2f7009ef750b2c12c220f377e0813), [`c9d6c7e`](https://github.com/vertz-dev/vertz/commit/c9d6c7ef368efdc905b4e96302798b2db65522aa), [`cac4e45`](https://github.com/vertz-dev/vertz/commit/cac4e452bd12b726c077ce2f48605bbc410a680f), [`9ccbe74`](https://github.com/vertz-dev/vertz/commit/9ccbe743c3c4eee109b69c9e3aff5df5f64c572e), [`4637095`](https://github.com/vertz-dev/vertz/commit/46370950e7f1e1f3247a945511500d8f1c3e1d76), [`e9cfc6a`](https://github.com/vertz-dev/vertz/commit/e9cfc6ad9b4b5dd5c518bea3c1982082d7e96e10), [`427e519`](https://github.com/vertz-dev/vertz/commit/427e5194a7f783c2accc246409bf146dcfa2f1b7), [`86fb89b`](https://github.com/vertz-dev/vertz/commit/86fb89bc7b7f681c45fd2ac823ab493a91574b38), [`41565d7`](https://github.com/vertz-dev/vertz/commit/41565d7960871c4a1f38f4019894302a4a7e7ff1), [`0d973b0`](https://github.com/vertz-dev/vertz/commit/0d973b03a06e8d53e23c4be315bfcc23ec1d534e), [`72348fe`](https://github.com/vertz-dev/vertz/commit/72348fe2fb0dfd8e63ec5f9f4db3973ecb3e494e), [`8873a05`](https://github.com/vertz-dev/vertz/commit/8873a052da73ab1f3d96c8680f3a6ecb40022285), [`027890d`](https://github.com/vertz-dev/vertz/commit/027890d736a3b47f545e3e110693f118041042b2), [`d760784`](https://github.com/vertz-dev/vertz/commit/d76078402df8eed4888589fd128142bb10e6d69a), [`2ae15d1`](https://github.com/vertz-dev/vertz/commit/2ae15d116fc58c59a430472a98198377ccde1e4e), [`cba472a`](https://github.com/vertz-dev/vertz/commit/cba472a554330cab18778c7c60e088e50a39a4ec), [`b5fbc7d`](https://github.com/vertz-dev/vertz/commit/b5fbc7d884b06c8a0cb0c48d22dae5fe2684a4cc), [`2672525`](https://github.com/vertz-dev/vertz/commit/26725257feb8570fab7e924b3d39a283b359608c), [`9a6eb66`](https://github.com/vertz-dev/vertz/commit/9a6eb6635b4c9776c3062e6d89ef79955435baa9), [`bfd3e9e`](https://github.com/vertz-dev/vertz/commit/bfd3e9e00eae4b1918e7d119fe8eaa245beb85ef), [`f356523`](https://github.com/vertz-dev/vertz/commit/f356523f7054b1b72d7936e3a7e13147904087dc), [`f9eccd5`](https://github.com/vertz-dev/vertz/commit/f9eccd56b2ecc4467b36b8e78bb3a072141ef93c), [`4079d6b`](https://github.com/vertz-dev/vertz/commit/4079d6b7567479f5f59648e81773f098c7696d02)]:
  - @vertz/ui-primitives@0.2.21
  - @vertz/ui@0.2.21
  - @vertz/ui-compiler@0.2.21
  - @vertz/ui-server@0.2.21
  - @vertz/ui-auth@0.2.19
  - @vertz/server@0.2.21
  - @vertz/cloudflare@0.2.21
  - @vertz/db@0.2.21
  - @vertz/errors@0.2.21
  - @vertz/fetch@0.2.21
  - @vertz/schema@0.2.21
  - @vertz/testing@0.2.21
  - @vertz/tui@0.2.21

## 0.2.20

### Patch Changes

- Updated dependencies [[`9a0a313`](https://github.com/vertz-dev/vertz/commit/9a0a3131656bb22a8cdfb351013c3a7a69cdd553)]:
  - @vertz/ui-server@0.2.20
  - @vertz/cloudflare@0.2.20
  - @vertz/db@0.2.20
  - @vertz/errors@0.2.20
  - @vertz/fetch@0.2.20
  - @vertz/schema@0.2.20
  - @vertz/server@0.2.20
  - @vertz/testing@0.2.20
  - @vertz/tui@0.2.20
  - @vertz/ui@0.2.20
  - @vertz/ui-compiler@0.2.20
  - @vertz/ui-primitives@0.2.20

## 0.2.19

### Patch Changes

- Updated dependencies [[`ae1a64a`](https://github.com/vertz-dev/vertz/commit/ae1a64a23608880b8e87ed2a44907eabddba873e)]:
  - @vertz/server@0.2.19
  - @vertz/cloudflare@0.2.19
  - @vertz/db@0.2.19
  - @vertz/errors@0.2.19
  - @vertz/fetch@0.2.19
  - @vertz/schema@0.2.19
  - @vertz/testing@0.2.19
  - @vertz/tui@0.2.19
  - @vertz/ui@0.2.19
  - @vertz/ui-compiler@0.2.19
  - @vertz/ui-primitives@0.2.19
  - @vertz/ui-server@0.2.19

## 0.2.18

### Patch Changes

- Updated dependencies [[`b4cb6b6`](https://github.com/vertz-dev/vertz/commit/b4cb6b6826583c05efcdfd0af0e046a49f6eed91), [`c2355f9`](https://github.com/vertz-dev/vertz/commit/c2355f9d3e13feac615b00d48406e4626e92869b), [`2406b51`](https://github.com/vertz-dev/vertz/commit/2406b5145360694def02081756c980bc58879bda), [`0e3156a`](https://github.com/vertz-dev/vertz/commit/0e3156afd8d3dea6cdb59fd26657f53558c408cc), [`e5ac67e`](https://github.com/vertz-dev/vertz/commit/e5ac67e24a05e0342a8c470ef741d7729ebeaf58), [`e015221`](https://github.com/vertz-dev/vertz/commit/e015221049179a19e260a3a6fdd46ec9557e7777)]:
  - @vertz/ui@0.2.18
  - @vertz/ui-auth@0.2.18
  - @vertz/server@0.2.18
  - @vertz/cloudflare@0.2.18
  - @vertz/db@0.2.18
  - @vertz/errors@0.2.18
  - @vertz/fetch@0.2.18
  - @vertz/schema@0.2.18
  - @vertz/testing@0.2.18
  - @vertz/tui@0.2.18
  - @vertz/ui-compiler@0.2.18
  - @vertz/ui-primitives@0.2.18
  - @vertz/ui-server@0.2.18

## 0.2.17

### Patch Changes

- [#1253](https://github.com/vertz-dev/vertz/pull/1253) [`f284697`](https://github.com/vertz-dev/vertz/commit/f284697218e3ebcc7a196e8a6633c822e206646e) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Extract `@vertz/ui-auth` package for JSX-based auth components. Moves `Avatar`, `UserAvatar`, `UserName`, `OAuthButton`, `OAuthButtons`, `AuthGate`, `AccessGate`, and `ProtectedRoute` from `@vertz/ui/auth` into the new `@vertz/ui-auth` package, converting DOM-primitive components to JSX. Non-component exports (`AuthContext`, `useAuth`, `can`, `createAccessProvider`, etc.) remain in `@vertz/ui/auth`.

- Updated dependencies [[`e69ef45`](https://github.com/vertz-dev/vertz/commit/e69ef4540fca9e47249fc18c3cd2a74be84f2db8), [`f284697`](https://github.com/vertz-dev/vertz/commit/f284697218e3ebcc7a196e8a6633c822e206646e), [`6d6a85c`](https://github.com/vertz-dev/vertz/commit/6d6a85c0fd9f354a8d077e2eb1afdcf065344b95)]:
  - @vertz/server@0.2.17
  - @vertz/ui-auth@0.2.17
  - @vertz/ui@0.2.17
  - @vertz/cloudflare@0.2.17
  - @vertz/db@0.2.17
  - @vertz/errors@0.2.17
  - @vertz/fetch@0.2.17
  - @vertz/schema@0.2.17
  - @vertz/testing@0.2.17
  - @vertz/tui@0.2.17
  - @vertz/ui-compiler@0.2.17
  - @vertz/ui-primitives@0.2.17
  - @vertz/ui-server@0.2.17

## 0.2.16

### Patch Changes

- [#1173](https://github.com/vertz-dev/vertz/pull/1173) [`caf4647`](https://github.com/vertz-dev/vertz/commit/caf464741b53fdd65be1c558cf2330172f6d2feb) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Fix package release correctness: vertz subpath exports now point to built dist artifacts instead of raw .ts source, Turbo test inputs include out-of-src test directories, and create-vertz-app exposes test/typecheck scripts

- Updated dependencies [[`15511ba`](https://github.com/vertz-dev/vertz/commit/15511ba68fe78c99ba7d056ef17db94d8380f9fa), [`97e9fc9`](https://github.com/vertz-dev/vertz/commit/97e9fc9a80548e2be111542513802269162f4136), [`2f574cc`](https://github.com/vertz-dev/vertz/commit/2f574cce9e941c63503efb2e32ecef7b53951725), [`d2f6baf`](https://github.com/vertz-dev/vertz/commit/d2f6baf560db958f56257879d5d69da200ed519d), [`24b81a2`](https://github.com/vertz-dev/vertz/commit/24b81a26f0064863c1e50cdd17c0fe0fc022f6ea), [`15511ba`](https://github.com/vertz-dev/vertz/commit/15511ba68fe78c99ba7d056ef17db94d8380f9fa), [`af0b64c`](https://github.com/vertz-dev/vertz/commit/af0b64c62480606cd9bb7ec9a25d7a4f0903d9cf), [`caf4647`](https://github.com/vertz-dev/vertz/commit/caf464741b53fdd65be1c558cf2330172f6d2feb), [`391096b`](https://github.com/vertz-dev/vertz/commit/391096b426e1debb6cee06b336768b0e20abc191), [`b061fc4`](https://github.com/vertz-dev/vertz/commit/b061fc4d04e851ae1ec6addd9342cec7b1a698f8), [`7de4b67`](https://github.com/vertz-dev/vertz/commit/7de4b67985065450262fa6f5a3acdc6b269f177e), [`d44234d`](https://github.com/vertz-dev/vertz/commit/d44234de726d5dfa786103b3e5a311754753f08e), [`6c33552`](https://github.com/vertz-dev/vertz/commit/6c3355265cd072d2c5b3d41c3c60e76d75c6e21c), [`d0e9dc5`](https://github.com/vertz-dev/vertz/commit/d0e9dc5065fea630cd046ef55f279fe9fb400086), [`e1938b0`](https://github.com/vertz-dev/vertz/commit/e1938b0f86129396d22f5db57792cfa805387e62), [`8c707ca`](https://github.com/vertz-dev/vertz/commit/8c707ca055f965526b043567b93844343e7a51e8), [`9f6f292`](https://github.com/vertz-dev/vertz/commit/9f6f292137d89064c1d86c2231e1f416fa1abd61), [`9ea1dc0`](https://github.com/vertz-dev/vertz/commit/9ea1dc08a892918af7fbe5433293cf7c370f34f0), [`02bac2a`](https://github.com/vertz-dev/vertz/commit/02bac2af689750d500f0846d700e89528a02627d), [`ab3f364`](https://github.com/vertz-dev/vertz/commit/ab3f36478018245cc9473217a9a3bf7b04c6a5cb), [`0f6d90a`](https://github.com/vertz-dev/vertz/commit/0f6d90adf785c52ff1e70187e3479941b2db896c), [`d8257a5`](https://github.com/vertz-dev/vertz/commit/d8257a5665704fa0f2c2e6646f3b5ab8c39c5cdc), [`c1c0638`](https://github.com/vertz-dev/vertz/commit/c1c06383b8ad50c833b64aa5009fe7b494bb559b), [`5dfaebc`](https://github.com/vertz-dev/vertz/commit/5dfaebc83853922f08120c2b5e56af7998752a00), [`667453b`](https://github.com/vertz-dev/vertz/commit/667453bb8011aecaba4cbc79b816409cc8cbc744), [`541305e`](https://github.com/vertz-dev/vertz/commit/541305e8f98f2cdcc3bbebd992418680402677fb)]:
  - @vertz/server@0.2.16
  - @vertz/ui@0.2.16
  - @vertz/ui-server@0.2.16
  - @vertz/db@0.2.16
  - @vertz/cloudflare@0.2.16
  - @vertz/ui-primitives@0.2.16
  - @vertz/ui-compiler@0.2.16
  - @vertz/fetch@0.2.16
  - @vertz/errors@0.2.16
  - @vertz/schema@0.2.16
  - @vertz/testing@0.2.16
  - @vertz/tui@0.2.16

## 0.2.15

### Patch Changes

- Updated dependencies [[`4a2d5b5`](https://github.com/vertz-dev/vertz/commit/4a2d5b504791ee772396248789b9ad65bd078abf), [`4a2d5b5`](https://github.com/vertz-dev/vertz/commit/4a2d5b504791ee772396248789b9ad65bd078abf), [`d0f0941`](https://github.com/vertz-dev/vertz/commit/d0f09419950bd0d6d9229a11fa9bf07f632fb85d)]:
  - @vertz/server@0.2.15
  - @vertz/ui@0.2.15
  - @vertz/cloudflare@0.2.15
  - @vertz/db@0.2.15
  - @vertz/errors@0.2.15
  - @vertz/fetch@0.2.15
  - @vertz/schema@0.2.15
  - @vertz/testing@0.2.15
  - @vertz/tui@0.2.15
  - @vertz/ui-compiler@0.2.15
  - @vertz/ui-primitives@0.2.15
  - @vertz/ui-server@0.2.15

## 0.2.14

### Patch Changes

- [#1089](https://github.com/vertz-dev/vertz/pull/1089) [`3254588`](https://github.com/vertz-dev/vertz/commit/3254588a2cfb3590eebda53a4648256cc4d51139) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Use `vertz` meta-package in scaffolded apps and add missing subpath exports (`db/sqlite`, `ui-server/bun-plugin`, `theme-shadcn`). Compiler now recognizes `vertz/*` imports alongside `@vertz/*`.

- Updated dependencies []:
  - @vertz/cloudflare@0.2.14
  - @vertz/db@0.2.14
  - @vertz/errors@0.2.14
  - @vertz/fetch@0.2.14
  - @vertz/schema@0.2.14
  - @vertz/server@0.2.14
  - @vertz/testing@0.2.14
  - @vertz/tui@0.2.14
  - @vertz/ui@0.2.14
  - @vertz/ui-compiler@0.2.14
  - @vertz/ui-primitives@0.2.14
  - @vertz/ui-server@0.2.14

## 0.2.13

### Patch Changes

- [#961](https://github.com/vertz-dev/vertz/pull/961) [`4bcfa46`](https://github.com/vertz-dev/vertz/commit/4bcfa46b97623c8d42b174cf3ac3d627c4ef3491) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Add `vertz/ui-server` subpath export to meta package

- Updated dependencies [[`337e1b3`](https://github.com/vertz-dev/vertz/commit/337e1b3dfca6768575e57cf54069beb4f37366b7), [`2f6d58a`](https://github.com/vertz-dev/vertz/commit/2f6d58a818d0ecbbd7999b0bfc072e2424640f59), [`127df59`](https://github.com/vertz-dev/vertz/commit/127df59424102142ac1aee9dfcc31b22c2959343), [`a5ceec8`](https://github.com/vertz-dev/vertz/commit/a5ceec812613d92f7261407e86b1a39993687a7a), [`3a79c2f`](https://github.com/vertz-dev/vertz/commit/3a79c2fad5bfbaed61f252cf2b908592e12a82bd), [`58fffce`](https://github.com/vertz-dev/vertz/commit/58fffceb6c4e1660fb3d4d1891cd4ce662dca22b), [`efda760`](https://github.com/vertz-dev/vertz/commit/efda76032901138dca7a22acd60ad947a4bdf02a), [`a9211ca`](https://github.com/vertz-dev/vertz/commit/a9211ca751305f541987b93d493d349838cf4822), [`3d2799a`](https://github.com/vertz-dev/vertz/commit/3d2799ac4c3e0d8f65d864b4471e205a64db886a), [`7b125db`](https://github.com/vertz-dev/vertz/commit/7b125db968ba9157ce97932b392cb3be7fcc0344), [`d4af7d0`](https://github.com/vertz-dev/vertz/commit/d4af7d0fa0ff1f3cfc21625e9bd16621f833f9cd), [`a82b2ec`](https://github.com/vertz-dev/vertz/commit/a82b2ec1ccc94f278916796783c33d81ffead211), [`45e84cf`](https://github.com/vertz-dev/vertz/commit/45e84cf2f11123bf3ed66ae8cf311efc1393238c), [`1011e51`](https://github.com/vertz-dev/vertz/commit/1011e51fbfe528e35930e3dd5c32b76568b0684a), [`de34f8d`](https://github.com/vertz-dev/vertz/commit/de34f8dc9d3e69b507874f33d80bf7dc4420001d), [`4eac71c`](https://github.com/vertz-dev/vertz/commit/4eac71c98369d12a0cd7a3cbbeda60ea7cc5bd05), [`eab229b`](https://github.com/vertz-dev/vertz/commit/eab229bc63a08ae6877ff4905d99c364a8694358)]:
  - @vertz/server@0.2.13
  - @vertz/ui@0.2.13
  - @vertz/ui-compiler@0.2.13
  - @vertz/ui-server@0.2.13
  - @vertz/db@0.2.13
  - @vertz/fetch@0.2.13
  - @vertz/errors@0.2.13
  - @vertz/cloudflare@0.2.13
  - @vertz/schema@0.2.13
  - @vertz/testing@0.2.13
  - @vertz/tui@0.2.13
  - @vertz/ui-primitives@0.2.13

## 0.2.12

### Patch Changes

- Updated dependencies [[`c7e3ec2`](https://github.com/vertz-dev/vertz/commit/c7e3ec2e926b0a2cd6d35f58124f3d7f50fc6fb9)]:
  - @vertz/ui@0.2.12
  - @vertz/cloudflare@0.2.12
  - @vertz/db@0.2.12
  - @vertz/errors@0.2.12
  - @vertz/fetch@0.2.12
  - @vertz/schema@0.2.12
  - @vertz/server@0.2.12
  - @vertz/testing@0.2.12
  - @vertz/tui@0.2.12
  - @vertz/ui-compiler@0.2.12
  - @vertz/ui-primitives@0.2.12

## 0.2.11

### Patch Changes

- Updated dependencies [[`275e4c7`](https://github.com/vertz-dev/vertz/commit/275e4c770f55b9e75b44d90f2cb586fff3eaeede), [`5ed4c1a`](https://github.com/vertz-dev/vertz/commit/5ed4c1a4c5c9ea946e97b1636011251c6287eaf4), [`5607c59`](https://github.com/vertz-dev/vertz/commit/5607c598c1c55485222fa2da192d0e0321f8b14a), [`523bbcb`](https://github.com/vertz-dev/vertz/commit/523bbcb12c1866a8334d5dac278cb51b157a5c7b), [`5607c59`](https://github.com/vertz-dev/vertz/commit/5607c598c1c55485222fa2da192d0e0321f8b14a), [`859e3da`](https://github.com/vertz-dev/vertz/commit/859e3dae660629d5d4f1e13c305c9201ee1d738d)]:
  - @vertz/ui-compiler@0.2.11
  - @vertz/ui@0.2.11
  - @vertz/cloudflare@0.2.11
  - @vertz/db@0.2.11
  - @vertz/errors@0.2.11
  - @vertz/fetch@0.2.11
  - @vertz/schema@0.2.11
  - @vertz/server@0.2.11
  - @vertz/testing@0.2.11
  - @vertz/tui@0.2.11
  - @vertz/ui-primitives@0.2.11

## 0.2.8

### Patch Changes

- Updated dependencies []:
  - @vertz/cloudflare@0.2.8
  - @vertz/db@0.2.8
  - @vertz/errors@0.2.8
  - @vertz/fetch@0.2.8
  - @vertz/schema@0.2.8
  - @vertz/server@0.2.8
  - @vertz/testing@0.2.8
  - @vertz/tui@0.2.8
  - @vertz/ui@0.2.8
  - @vertz/ui-compiler@0.2.8
  - @vertz/ui-primitives@0.2.8

## 0.2.7

### Patch Changes

- Updated dependencies []:
  - @vertz/cloudflare@0.2.7
  - @vertz/db@0.2.7
  - @vertz/errors@0.2.7
  - @vertz/fetch@0.2.7
  - @vertz/schema@0.2.7
  - @vertz/server@0.2.7
  - @vertz/testing@0.2.7
  - @vertz/tui@0.2.7
  - @vertz/ui@0.2.7
  - @vertz/ui-compiler@0.2.7
  - @vertz/ui-primitives@0.2.7

## 0.2.6

### Patch Changes

- Updated dependencies []:
  - @vertz/cloudflare@0.2.6
  - @vertz/db@0.2.6
  - @vertz/errors@0.2.6
  - @vertz/fetch@0.2.6
  - @vertz/schema@0.2.6
  - @vertz/server@0.2.6
  - @vertz/testing@0.2.6
  - @vertz/tui@0.2.6
  - @vertz/ui@0.2.6
  - @vertz/ui-compiler@0.2.6
  - @vertz/ui-primitives@0.2.6

## 0.2.5

### Patch Changes

- Updated dependencies []:
  - @vertz/cloudflare@0.2.5
  - @vertz/db@0.2.5
  - @vertz/errors@0.2.5
  - @vertz/fetch@0.2.5
  - @vertz/schema@0.2.5
  - @vertz/server@0.2.5
  - @vertz/testing@0.2.5
  - @vertz/tui@0.2.5
  - @vertz/ui@0.2.5
  - @vertz/ui-compiler@0.2.5
  - @vertz/ui-primitives@0.2.5

## 0.2.4

### Patch Changes

- Updated dependencies [[`a986d07`](https://github.com/vertz-dev/vertz/commit/a986d0788ca0210dfa4f624153d4bda72257a78c)]:
  - @vertz/ui-compiler@0.2.4
  - @vertz/ui-primitives@0.2.2
  - @vertz/cloudflare@0.2.4
  - @vertz/schema@0.2.4
  - @vertz/testing@0.2.4
  - @vertz/db@0.2.4
  - @vertz/ui@0.2.2
  - @vertz/server@0.2.4

## 0.2.3

### Patch Changes

- Updated dependencies [[`62dddcb`](https://github.com/vertz-dev/vertz/commit/62dddcbcb4943b12a04bca8466b09ae21901070b), [`62dddcb`](https://github.com/vertz-dev/vertz/commit/62dddcbcb4943b12a04bca8466b09ae21901070b), [`b0b6115`](https://github.com/vertz-dev/vertz/commit/b0b6115e0389447ffb951e875b5ce224e4ace51c)]:
  - @vertz/tui@0.2.3
  - @vertz/ui-compiler@0.2.3
  - @vertz/server@0.2.3
  - @vertz/testing@0.2.3
  - @vertz/cloudflare@0.2.3
  - @vertz/ui-primitives@0.2.2
  - @vertz/schema@0.2.3
  - @vertz/db@0.2.3
  - @vertz/ui@0.2.2

## 0.2.2

### Patch Changes

- Updated dependencies [[`b6cb0a0`](https://github.com/vertz-dev/vertz/commit/b6cb0a0e3de68974ce1747063288aef7a199f084)]:
  - @vertz/server@0.2.2
  - @vertz/ui@0.2.2
  - @vertz/schema@0.2.2
  - @vertz/testing@0.2.2
  - @vertz/tui@0.2.2
  - @vertz/ui-compiler@0.2.2
  - @vertz/ui-primitives@0.2.2
  - @vertz/db@0.2.2
  - @vertz/cloudflare@0.2.2

## 0.1.1

### Patch Changes

- Updated dependencies [[`a207936`](https://github.com/vertz-dev/vertz/commit/a2079362c54a8b61ea2368039abcb08681448380), [`db53497`](https://github.com/vertz-dev/vertz/commit/db534979df714d51227a34b4d5b80960e34ec33c), [`b2d43d4`](https://github.com/vertz-dev/vertz/commit/b2d43d4f265e4b1a806b3e96f00721cc38cc07e8), [`2ec4dd3`](https://github.com/vertz-dev/vertz/commit/2ec4dd3be1ac13f74015e977a699cd59fd7291bc), [`259e250`](https://github.com/vertz-dev/vertz/commit/259e2501116f805fed49b95471aaeb4f80515256), [`6443339`](https://github.com/vertz-dev/vertz/commit/64433394142ddff76d8021b25259c9c901d62b1e), [`3407afd`](https://github.com/vertz-dev/vertz/commit/3407afdf543481cd559e550454144d16e6a26e06), [`f3b132a`](https://github.com/vertz-dev/vertz/commit/f3b132af4f6ff39e967d4ca3d33f7e6ee12eff84), [`4f780bb`](https://github.com/vertz-dev/vertz/commit/4f780bba6bee7a493c9a1e0b8463ea2126a7285b), [`c38def6`](https://github.com/vertz-dev/vertz/commit/c38def6b6e060f63afeaacd93afa85aae9154833), [`0a33c14`](https://github.com/vertz-dev/vertz/commit/0a33c142a12a54e0da61423701ca338118ab9c98), [`0f1c028`](https://github.com/vertz-dev/vertz/commit/0f1c028dd6bb90e37ac71f60e40ba0be774cca11), [`6814cd8`](https://github.com/vertz-dev/vertz/commit/6814cd8da818cd0b36deaea132ca589cf6a03a89), [`7207c4c`](https://github.com/vertz-dev/vertz/commit/7207c4c44c2fc83f67459cbcba8e6010b4d05145), [`a454791`](https://github.com/vertz-dev/vertz/commit/a454791e0c6866cbad1d0d96bc3c0688282b021b), [`e17ccb2`](https://github.com/vertz-dev/vertz/commit/e17ccb261ecebc1ca7d58b75365869cb29253a3c), [`948f127`](https://github.com/vertz-dev/vertz/commit/948f127bf4b752274800c045d010590f1cc266d8), [`9ee0308`](https://github.com/vertz-dev/vertz/commit/9ee03084f71803b04eef5f05ced2f90b52a9fa8e), [`63f074e`](https://github.com/vertz-dev/vertz/commit/63f074eefa96b49eb72724f8ec377a14a1f2c630)]:
  - @vertz/server@0.2.0
  - @vertz/testing@0.2.0
  - @vertz/db@0.2.0
  - @vertz/schema@0.2.0
  - @vertz/ui-compiler@1.0.0
  - @vertz/ui@0.2.0
