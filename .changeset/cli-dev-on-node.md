---
'@vertz/cli': patch
---

`vertz dev` runs on Node: it watches `src/`, rebuilds the server entry with esbuild and restarts a Node server process (served like `vertz start`) on every change, and reruns codegen next to the restart. The vtz-only `--open` and `--no-typecheck` options are removed.
