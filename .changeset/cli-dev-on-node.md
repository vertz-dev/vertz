---
'@vertz/cli': patch
---

`vertz dev` no longer needs the vtz runtime. On Node it watches `src/`, rebuilds the server entry with esbuild and restarts a Node server process (served like `vertz start`) on every change, rerunning codegen next to the restart. Projects with a `wrangler.toml` / `wrangler.json` / `wrangler.jsonc` (or `--target cloudflare`) run the project's `wrangler dev` with the codegen watcher beside it. The vtz-only `--open` and `--no-typecheck` options are removed, and so is the optional `@vertz/runtime` dependency.
