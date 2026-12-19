#!/usr/bin/env node
// Checked in (not built) so pnpm can link the `vertz` bin in a workspace before dist/
// exists; the CLI itself is dist/vertz.js, built from src/vertz.ts.
import '../dist/vertz.js';
