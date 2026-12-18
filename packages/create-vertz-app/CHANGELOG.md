# @vertz/create-vertz-app

## 0.2.81

## 0.2.80

## 0.2.79

## 0.2.78

## 0.2.77

### Patch Changes

- [#2935](https://github.com/vertz-dev/vertz/pull/2935) [`d1d2498`](https://github.com/vertz-dev/vertz/commit/d1d24987a9aeff8e7cd33a2328a94ad6810cbd5c) Thanks [@matheuspoleza](https://github.com/matheuspoleza)! - feat(vtz): `vertz_browser_screenshot` MCP tool — headless pixel-perfect PNG of any dev-server route

  Closes Phase 1 of [#2865](https://github.com/vertz-dev/vertz/issues/2865).

  New MCP tool exposed by every `vtz dev` session (no flags, no setup):

  ```
  vertz_browser_screenshot({
    url: '/tasks',                              // path or same-origin URL
    viewport?: { width: 375, height: 667 },     // default 1280x720
    fullPage?: true,                            // default false
    crop?: '.my-component',                     // or { text | name | label: string }
    waitFor?: 'networkidle',                    // or 'domcontentloaded' | 'load'
  })
  ```

  Returns two MCP content blocks: the base64 PNG (rendered inline in the agent's UI) plus JSON metadata with `path`, `url`, `dimensions`, `pageUrl`, and `capturedInMs`. PNGs persist to `.vertz/artifacts/screenshots/` and are served via `GET /__vertz_artifacts/screenshots/:filename` so humans can click the metadata URL to open the image.

  Architecture:

  - **`server::screenshot::fetcher`** — probes `$VERTZ_CHROME_PATH` and common system paths (`/Applications/Google Chrome.app`, `/usr/bin/google-chrome`, `/usr/bin/chromium`). Falls back to Chrome for Testing JSON index + SHA-256 verified download into `~/.vertz/chromium/` (or `$XDG_CACHE_HOME` / `$TMPDIR` if `$HOME` is read-only). Multi-process-safe via `fs2::try_lock_exclusive` on `<cache_dir>/.lock`; partial extractions are cleaned up on failure via a scope guard.
  - **`server::screenshot::pool`** — lazy + TTL (60s) browser pool around a `BrowserSpawner` trait. Concurrent captures during launch share a `futures::Shared` future (exactly one Browser per cold start). Warm captures run concurrently through a `tokio::sync::RwLock` on the handle — `close()` takes the write guard so TTL-triggered teardown waits for in-flight captures instead of interrupting them.
  - **`server::screenshot::chromium`** — production `BrowserSpawner` wrapping `chromiumoxide::Browser`. Handler task is abort-owned by the handle; `close()` is bounded to 2s via `tokio::time::timeout` so a wedged Chrome child can't block server shutdown.
  - **`server::screenshot::capture_tool`** — MCP entrypoint. Validates URL (same-origin only, rejects external and protocol-relative), normalizes paths to `http://localhost:PORT/...`, detects AUTH_REQUIRED by matching the final URL's last segment against `login`/`signin`/`sign_in`/`sign-in`/`signup`/`sign_up`/`sign-up`/`authenticate`/`session/new` (returns the redirect finalUrl so the agent can audit), persists the PNG through `server::screenshot::artifacts`, and maps `PoolError` variants to MCP error codes (`URL_INVALID`, `CHROME_LAUNCH_FAILED`, `NAVIGATION_FAILED`, `SELECTOR_INVALID`, `SELECTOR_NOT_FOUND`, `CAPTURE_FAILED`, `AUTH_REQUIRED`).

  Safety posture:

  - Download path enforces a 500 MB cap checked against `Content-Length` AND the running stream total — a hostile server can't OOM `vtz`.
  - `expected_sha256` must be 64 lowercase hex chars up front; empty / malformed SHAs can't accidentally disable integrity enforcement.
  - Zip extraction uses `enclosed_name()` for path traversal + explicit `S_IFLNK` check to reject symlink entries; file-type bits are masked off before `set_permissions`.
  - Artifact HTTP route uses a strict allowlist: `^[A-Za-z0-9._-]+\.png$`, no leading dot, no `..`, no path traversal. Returns 404 on any mismatch (no existence leaks).
  - `remove_quarantine` uses absolute `/usr/bin/xattr` to defeat PATH injection on macOS.

  Template + docs:

  - `@vertz/create-vertz-app`'s generated `.claude/rules/dev-server-tools.md` now documents the tool with the canonical patterns (default route, multi-viewport for layout, CSS/text-match crops) and an explicit "when to skip" clause so agents don't screenshot pure backend changes.
  - Public Mintlify docs at `/guides/dev-server-tools` gained a full `vertz_browser_screenshot` reference section: examples, parameter table, error codes, scope limits, artifact naming.

  Phase 1 scope deliberately excluded: impersonation / auth-aware capture, visual regression diffing, non-Chromium browsers, Windows support, overlay / human-to-agent visual feedback. Tracked as future issues.

  Linux E2E CI job runs the pool + spawner against a real Chrome on every `native/**` change. macOS E2E deferred — `browser-actions/setup-chrome@v1` on Apple Silicon hangs at first launch (Gatekeeper / quarantine on the installed Chrome.app). Tracked as a follow-up.

## 0.2.76

## 0.2.75

## 0.2.74

## 0.2.73

### Patch Changes

- [#2822](https://github.com/vertz-dev/vertz/pull/2822) [`a06aaae`](https://github.com/vertz-dev/vertz/commit/a06aaae48e5e5612c36b4dd29dd6e0adebdc776a) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Rename `vertz/env` → `vertz/client` so tsconfig `types` discoverability matches
  the Vite convention. The augmentation now correctly types `ImportMeta.hot` as
  `ImportMetaHot | undefined` (it only exists in dev), adds the `accept(cb)`
  callback overload for the in-repo HMR pattern, and drops the Bun-only
  `ImportMeta.main` property. Migrate by updating `tsconfig.json` to
  `"types": ["vertz/client"]` and call sites to `import.meta.hot?.accept()`.

  Closes #2777.

## 0.2.72

## 0.2.71

## 0.2.70

## 0.2.69

## 0.2.68

## 0.2.67

## 0.2.66

## 0.2.65

## 0.2.64

## 0.2.63

## 0.2.62

## 0.2.61

## 0.2.60

## 0.2.59

## 0.2.58

### Patch Changes

- [#2479](https://github.com/vertz-dev/vertz/pull/2479) [`4ccb5db`](https://github.com/vertz-dev/vertz/commit/4ccb5db72f7b14f9cb3d50bff77dc26a34c8bd53) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - fix(create-vertz-app): add DialogStackProvider and `w:full` to todo-app template

  fix(ui): fix DialogStackProvider hydration — add `display:contents` so wrapper doesn't break layout

  fix(theme-shadcn): fix dialog centering — add `margin: auto` to wrapper, use explicit panel width `min(28rem, calc(100vw - 2rem))`

## 0.2.57

### Patch Changes

- [#2464](https://github.com/vertz-dev/vertz/pull/2464) [`f9ac074`](https://github.com/vertz-dev/vertz/commit/f9ac0740448bbcece50886a387184898da625933) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - fix(create-vertz-app): add DialogStackProvider to todo-app template

  The todo-app template's `app.tsx` was missing `DialogStackProvider`, causing a runtime crash when the `TaskItem` component called `useDialogStack()` for delete confirmation.

  fix(ui): fix DialogStackProvider hydration — children silently dropped

  `DialogStackProvider` used `DocumentFragment` + `__insert` which no-ops Node values during hydration. Restructured to use `__enterChildren`/`__exitChildren`/`__append` pattern (matching `ThemeProvider`) so children are properly claimed from SSR DOM.

  fix(runtime): return 200 for routerless apps instead of 404

  Changed `matched_route_patterns` from `Vec<String>` to `Option<Vec<String>>` — `None` means no router (200), `Some(empty)` means router matched nothing (404).

  fix(runtime): wait for API isolate init instead of returning 503

  The API handler now calls `wait_for_init()` instead of returning 503 immediately when the isolate hasn't finished initializing, preventing race conditions on first request.

## 0.2.56

## 0.2.55

## 0.2.54

## 0.2.53

## 0.2.52

## 0.2.51

## 0.2.50

## 0.2.49

## 0.2.48

## 0.2.47

## 0.2.46

## 0.2.45

## 0.2.44

## 0.2.43

## 0.2.42

## 0.2.41

## 0.2.40

## 0.2.39

## 0.2.38

## 0.2.37

## 0.2.36

## 0.2.35

## 0.2.34

## 0.2.33

## 0.2.32

## 0.2.31

## 0.2.30

## 0.2.29

## 0.2.28

## 0.2.27

## 0.2.26

## 0.2.25

### Patch Changes

- [#1734](https://github.com/vertz-dev/vertz/pull/1734) [`04673a3`](https://github.com/vertz-dev/vertz/commit/04673a32a4849db08d80bb39caf801295fec9832) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Remove deprecated `ListTransition` component — use `<List animate>` instead

  `ListTransition` and `ListTransitionProps` are no longer exported from `@vertz/ui`. Use `<List animate>` from `@vertz/ui/components`:

  ```tsx
  // Before
  import { ListTransition } from "@vertz/ui";

  <ListTransition
    each={items}
    keyFn={(item) => item.id}
    children={(item) => <TodoItem task={item} />}
  />;

  // After
  import { List } from "@vertz/ui/components";

  <List animate>
    {items.map((item) => (
      <List.Item key={item.id}>
        <TodoItem task={item} />
      </List.Item>
    ))}
  </List>;
  ```

- [#1732](https://github.com/vertz-dev/vertz/pull/1732) [`841c9ae`](https://github.com/vertz-dev/vertz/commit/841c9ae69b559d25ed443d3c5fa8e21b2fd174bf) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Remove `queryMatch` primitive — use direct conditional rendering instead

  `queryMatch()` has been removed. Replace with direct conditionals on query signal properties:

  ```tsx
  // Before
  {
    queryMatch(tasks, {
      loading: () => <Spinner />,
      error: (err) => <Error error={err} />,
      data: (data) => <List items={data.items} />,
    });
  }

  // After
  {
    tasks.loading && <Spinner />;
  }
  {
    tasks.error && <Error error={tasks.error} />;
  }
  {
    tasks.data && <List items={tasks.data.items} />;
  }
  ```

## 0.2.24

## 0.2.23

## 0.2.22

### Patch Changes

- [#1506](https://github.com/vertz-dev/vertz/pull/1506) [`92262cc`](https://github.com/vertz-dev/vertz/commit/92262cc2d6b2b975994b6d4fc223b35c4ae716a5) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Stop exporting components directly from theme package. Scaffolded apps now use `registerTheme()` + `@vertz/ui/components` imports instead of destructuring from `configureTheme()`.

## 0.2.21

### Patch Changes

- [#1307](https://github.com/vertz-dev/vertz/pull/1307) [`2b462a9`](https://github.com/vertz-dev/vertz/commit/2b462a96eaa747bdd6448763a7d76c0e7a4fee21) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Read CLI version from package.json instead of hardcoded value and show version in scaffold output

## 0.2.20

### Patch Changes

- [#1281](https://github.com/vertz-dev/vertz/pull/1281) [`9a0a313`](https://github.com/vertz-dev/vertz/commit/9a0a3131656bb22a8cdfb351013c3a7a69cdd553) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Add favicon to scaffold template and auto-detect it in the dev server

## 0.2.19

## 0.2.18

## 0.2.17

## 0.2.16

### Patch Changes

- [#1173](https://github.com/vertz-dev/vertz/pull/1173) [`caf4647`](https://github.com/vertz-dev/vertz/commit/caf464741b53fdd65be1c558cf2330172f6d2feb) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Fix package release correctness: vertz subpath exports now point to built dist artifacts instead of raw .ts source, Turbo test inputs include out-of-src test directories, and create-vertz-app exposes test/typecheck scripts

## 0.2.15

## 0.2.14

### Patch Changes

- [#1089](https://github.com/vertz-dev/vertz/pull/1089) [`3254588`](https://github.com/vertz-dev/vertz/commit/3254588a2cfb3590eebda53a4648256cc4d51139) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Use `vertz` meta-package in scaffolded apps and add missing subpath exports (`db/sqlite`, `ui-server/bun-plugin`, `theme-shadcn`). Compiler now recognizes `vertz/*` imports alongside `@vertz/*`.

## 0.2.13

### Patch Changes

- [#944](https://github.com/vertz-dev/vertz/pull/944) [`cbda042`](https://github.com/vertz-dev/vertz/commit/cbda042603f9137cea2f032b7c842edc4c341dd7) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Add `vertz start` command to serve production builds. Supports API-only, UI-only, and full-stack modes with SSR, static file serving, CSS inlining, and graceful shutdown.

## 0.2.12

## 0.2.11

## 0.2.8

### Patch Changes

- [#903](https://github.com/vertz-dev/vertz/pull/903) [`2a2cadc`](https://github.com/vertz-dev/vertz/commit/2a2cadcaf6dee9eee9c4f869bb387f7bff67a123) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Add bunfig.toml and bun-plugin-shim.ts to scaffolded projects. Without these, Bun's dev server client bundler skips the Vertz compiler plugin, causing SSR content to vanish after hydration.

## 0.2.7

## 0.2.6

## 0.2.5

## 0.2.2

### Patch Changes

- [#878](https://github.com/vertz-dev/vertz/pull/878) [`62dddcb`](https://github.com/vertz-dev/vertz/commit/62dddcbcb4943b12a04bca8466b09ae21901070b) Thanks [@viniciusdacal](https://github.com/viniciusdacal)! - Fix bin entry: change shebang to `#!/usr/bin/env bun` and import from `dist/` instead of `src/` so the published CLI actually runs.
