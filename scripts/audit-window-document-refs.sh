#!/usr/bin/env bash
# Audit unguarded `window.` / `document.` / `location.` / `history.` references
# in packages that are transitively reachable from server handlers.
#
# After #2760, server handlers run in a clean Worker-like V8 context with no
# browser globals. If a handler imports a module that evaluates `window.foo` at
# module load, it will crash. This script is a trip-wire for accidental new
# references.
#
# The ALLOWLIST below is a snapshot of files that currently reference DOM
# globals. Each entry has been audited for one of:
#   - `typeof window !== 'undefined'` / `typeof document !== 'undefined'` guard
#   - Reference lives inside a function body that only runs in a real browser
#     context (e.g. mount(), client-only components, test utilities)
#   - File is in `src/test/` or `src/__tests__/` (explicitly client-side)
#
# The check is per-file, not per-line: adding a NEW file with any non-comment
# `window.X` match fails the audit. An existing allowlisted file can add more
# refs without tripping the audit — reviewing those belongs in code review.
#
# When a new file in one of the audited packages starts referencing a DOM
# global, CI fails and the author must either:
#   - Move the reference behind a `typeof window !== 'undefined'` guard AND
#     confirm no module-top-level access, then add the file to the allowlist
#     with a justification, or
#   - Refactor so the file no longer touches DOM globals.
#
# Passing the audit does NOT prove a file is correct, only that the set of
# files touching DOM globals has not grown.

set -euo pipefail

PACKAGES=(
  "packages/server/src"
  "packages/agents/src"
  "packages/codegen/src"
)

# Allowlist — files that reference DOM globals in non-comment code. Each entry
# must gate access with `typeof window !== 'undefined'` or only run in a
# browser context. Empty since the UI packages were removed.
ALLOWLIST=()

# Matches:
#   - Dotted access:  foo.window.bar, document.body, !location, history.back()
#   - Bracket access: globalThis['window'], obj["document"]
# Does NOT catch destructuring (`const { window } = ...`), dynamic keys, or
# type-cast bypasses (`(g as any).window`). The trip-wire leaves those to
# human review — the goal is to make the easy/accidental references fail CI.
PATTERN='(^|[^A-Za-z_.$])(window|document|location|history)\.|\[["'"'"'](window|document|location|history)["'"'"']\]'

declare -A ALLOWED
for f in "${ALLOWLIST[@]}"; do
  ALLOWED["$f"]=1
done

# Match line. Returns 0 (true) if the match at $line is a non-comment hit.
# Filters out lines that are:
#   - entirely a `//` single-line comment
#   - block-comment continuation lines starting with `*` (JSDoc, /* ... */)
#   - lines where the DOM ref only appears after a `//` comment marker
is_real_hit() {
  local line="$1"
  # Strip leading whitespace
  local trimmed="${line#"${line%%[![:space:]]*}"}"
  # Lines starting with //, *, /*, or /** are comments.
  case "$trimmed" in
    //*|'*'*|'/*'*) return 1 ;;
  esac
  # If the match appears only AFTER a // on the same line, treat as comment
  local before_comment="${line%%//*}"
  if [[ "$before_comment" != "$line" ]]; then
    if ! echo "$before_comment" | grep -qE "$PATTERN"; then
      return 1
    fi
  fi
  return 0
}

declare -A OFFENDERS=()

while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  file="${hit%%:*}"
  rest="${hit#*:}"
  # rest is LINENO:CONTENT
  content="${rest#*:}"

  if [[ -n "${ALLOWED[$file]:-}" ]]; then
    continue
  fi
  case "$file" in
    *.test.ts|*.test-d.ts|*.test.tsx) continue ;;
  esac
  if is_real_hit "$content"; then
    OFFENDERS["$file"]=1
  fi
done < <(grep -rnE "$PATTERN" "${PACKAGES[@]}" \
  --include='*.ts' --include='*.tsx' \
  --exclude-dir=__tests__ --exclude-dir=node_modules \
  2>/dev/null || true)

offender_count=${#OFFENDERS[@]}
if [ "$offender_count" -gt 0 ]; then
  echo "::error::New handler-reachable DOM references found:"
  for file in "${!OFFENDERS[@]}"; do
    echo "  $file"
  done | sort
  echo ""
  echo "Server handlers run in a Worker-like V8 context without 'window',"
  echo "'document', 'location', or 'history'. Any module evaluated at load"
  echo "time that touches these globals will crash the handler."
  echo ""
  echo "Options:"
  echo "  1. Refactor the file so it doesn't reference DOM globals."
  echo "  2. Ensure every reference is behind a 'typeof window !== \"undefined\"'"
  echo "     guard (or lives inside a function only called in the browser),"
  echo "     then add the file to the ALLOWLIST in"
  echo "     scripts/audit-window-document-refs.sh with a one-line rationale."
  exit 1
fi

echo "Handler-reachable DOM reference audit: OK"
