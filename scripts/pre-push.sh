#!/bin/bash
set -euo pipefail

# Pre-push quality gate — mirrors GitHub CI.
# Run this before every push. If it fails, don't push.
#
# Usage: bash scripts/pre-push.sh

echo "🔒 Running pre-push quality gate..."
echo ""

echo "▶ Lint & format"
pnpm exec oxlint packages/
pnpm exec oxfmt --check packages/

echo "▶ Repo guard and codemod tests"
pnpm run test:repo
pnpm run test:codemods

# Runs: turbo run build typecheck test
echo "▶ Running: pnpm run ci"
pnpm run ci

echo ""
echo "✅ All quality gates passed. Safe to push."
