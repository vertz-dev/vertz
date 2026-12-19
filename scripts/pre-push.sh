#!/bin/bash
set -euo pipefail

# Pre-push quality gate — mirrors GitHub CI.
# Run this before every push. If it fails, don't push.
#
# Usage: bash scripts/pre-push.sh

echo "🔒 Running pre-push quality gate..."
echo ""

# Ensure Postgres is running (integration tests need it)
if ! pg_isready -h localhost -p 5432 -U postgres &>/dev/null; then
  echo "▶ Starting Postgres (docker compose up -d)..."
  docker compose up -d --wait
  echo ""
fi

export DATABASE_TEST_URL=postgres://postgres:postgres@localhost:5432/vertz_test

echo "▶ Lint & format"
pnpm exec oxlint packages/
pnpm exec oxfmt --check packages/

echo "▶ Repo guard and codemod tests"
pnpm run test:repo
pnpm run test:codemods

# Runs: turbo run build typecheck test (excludes the vtz-based example)
echo "▶ Running: pnpm run ci"
pnpm run ci

echo ""
echo "✅ All quality gates passed. Safe to push."
