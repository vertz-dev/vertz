#!/usr/bin/env bash
set -euo pipefail

# Ensure node_modules/.bin is on PATH (changesets action may not inherit GITHUB_PATH)
export PATH="$PWD/node_modules/.bin:$PATH"

# Publish every public workspace package (pnpm-workspace.yaml) whose version is not on
# npm yet. pnpm skips private packages and already-published versions, and replaces
# `workspace:` ranges with the concrete versions in each published package.json.
# Packages must be built first (`pnpm turbo run build`, done by release.yml).
pnpm publish -r --access public --provenance --no-git-checks

# Create git tags (changeset tag). changesets/action reads its "New tag:" lines to
# create the GitHub releases.
changeset tag 2>/dev/null || true
