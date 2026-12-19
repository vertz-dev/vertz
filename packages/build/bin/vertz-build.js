#!/usr/bin/env node
// Checked in (not built) so pnpm can link the `vertz-build` bin in a workspace before
// dist/ exists; the CLI itself is dist/cli.js.
import '../dist/cli.js';
