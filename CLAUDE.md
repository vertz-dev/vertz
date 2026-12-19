# Vertz Framework

## What is Vertz?

Vertz is a TypeScript backend framework. It includes:

- **Database ORM** (`@vertz/db`) — typed queries, migrations, PostgreSQL + SQLite + D1
- **API server** (`@vertz/server`) — entities, services, REST endpoints, auto-generated OpenAPI
- **Typed SDK** (`@vertz/fetch`, `@vertz/codegen`) — a generated client for your entities and services
- **AI agents** (`@vertz/agents`) — agents, typed tools, workflows on Cloudflare Workers
- **CLI** (`@vertz/cli`, the `vertz` command) — dev server, build, start, codegen, database migrations

Vertz apps run on Node.js (22+), Bun and Cloudflare Workers. `vertz dev` is a watch loop on Node (or `wrangler dev` for projects with a wrangler config); `vertz start` serves the build through the `@vertz/core` Node adapter.

One schema definition (`d.table()`) drives the database, API types, OpenAPI spec and client SDK — if it builds, it works.

**Read [VISION.md](./VISION.md) and [MANIFESTO.md](./MANIFESTO.md) before making any design decision.** Every API, architecture choice, and implementation approach must align with the 8 principles in the vision.

## Stack

- Runtime: Node.js ≥ 22
- Package manager: pnpm 10 (`packageManager: pnpm@10.34.10`; a global pnpm 9.x breaks the git hooks — use corepack, `npm i -g pnpm@10` or Volta)
- Task runner: turbo (`build`, `typecheck`, `test` per package)
- Language: TypeScript (strict mode)
- Test runner: Vitest (`vitest run` in each package)
- Linter: oxlint
- Formatter: oxfmt
- Git hooks: lefthook (`pre-push` runs lint, format, repo guards, build, typecheck and tests)
- Monorepo: pnpm workspaces under `packages/`

## Development

```bash
pnpm install                                 # Install dependencies (and the lefthook hooks)
pnpm turbo run build                         # Build all packages
pnpm turbo run build typecheck test          # Build, typecheck and test everything
pnpm --filter @vertz/server test             # Test one package
pnpm --filter @vertz/server exec vitest run src/foo.test.ts   # One test file
pnpm --filter @vertz/server exec vitest run --coverage        # Coverage for one package
pnpm exec oxlint packages/                   # Lint
pnpm exec oxlint --fix <files>               # Auto-fix lint issues
pnpm exec oxfmt --check packages/            # Format check
pnpm exec oxfmt <files>                      # Auto-format
pnpm run test:repo                           # Repo guard tests (scripts/__tests__)
```

## Git

- **NEVER commit or push directly to `main`.** Always create a branch and open a PR.
- See `.claude/rules/workflow.md` for branch naming, commits, and PR requirements.

## Conventions

- Strict TDD: Red → Green → Refactor. Every behavior needs a failing test first.
- Run quality gates (lint, format, typecheck) after every green.
- No `@ts-ignore` — use `@ts-expect-error` with a description.
- No `as any` — maintain full type safety.
- Single quotes, semicolons, trailing commas, 2-space indent, 100 char line width.
- See `CONTRIBUTING.md` and `.claude/rules/` for detailed guidelines.

## Quality Gates (must all pass before push)

```bash
pnpm turbo run build typecheck test && pnpm exec oxlint packages/ && pnpm exec oxfmt --check packages/
```
