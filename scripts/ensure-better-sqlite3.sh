#!/usr/bin/env bash
# Make sure better-sqlite3's native binding exists for the current Node.
#
# `vtz install` runs `postinstall` scripts only, so better-sqlite3's `install`
# script (prebuild-install || node-gyp) never runs and
# node_modules/better-sqlite3/build/Release/better_sqlite3.node is missing.
# This downloads the prebuilt binary for the Node on PATH. No-op when the
# binding already loads.
#
# Temporary: goes away with the pnpm switch (onlyBuiltDependencies: better-sqlite3).

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

if node -e "new (require('better-sqlite3'))(':memory:').close()" 2>/dev/null; then
  exit 0
fi

echo "Fetching the better-sqlite3 prebuilt binary for Node $(node --version)..."
(cd node_modules/better-sqlite3 && npx --yes prebuild-install@7 -r node)
node -e "new (require('better-sqlite3'))(':memory:').close()"
