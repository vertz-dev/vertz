---
'@vertz/cli': patch
---

`vertz dev` no longer waits for a new server process to report ready before it handles the next change. A server that never finishes booting (a top-level `await` that never settles, an unreachable database) is stopped and replaced on the next save, and Ctrl-C stops it without leaving the process behind.
