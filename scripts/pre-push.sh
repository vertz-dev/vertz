#!/bin/bash
set -euo pipefail

# Pre-push quality gate — mirrors GitHub CI exactly.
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

# db/agents tests open SQLite through better-sqlite3's native binding.
bash scripts/ensure-better-sqlite3.sh

# Runs: turbo run lint build typecheck test (excludes examples)
echo "▶ Running: vtz run ci"
vtz run ci

echo ""
echo "✅ All quality gates passed. Safe to push."
