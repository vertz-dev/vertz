#!/usr/bin/env bash
set -euo pipefail

# Ensure node_modules/.bin is on PATH (changesets action may not inherit GITHUB_PATH)
export PATH="$PWD/node_modules/.bin:$PATH"

# Run changeset version to bump npm package versions
changeset version

# Keep pnpm-lock.yaml in sync with the bumped manifests, so the version PR installs
# with --frozen-lockfile.
pnpm install --lockfile-only

# Read the new version from a source package (source of truth after changeset version)
VERSION=$(jq -r '.version' packages/core/package.json)

echo "Syncing version $VERSION to version.txt..."
echo "$VERSION" > version.txt

echo "All versions synced to $VERSION"
