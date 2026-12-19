# Contributing to Vertz

Thanks for your interest in Vertz! We're building this framework in public and value community input.

## How to Contribute

Right now, the best ways to contribute are:

### Open an Issue

- **Bug reports** — Found something broken? Open an issue with steps to reproduce.
- **Feature requests** — Have an idea? We want to hear it.
- **Questions & discussion** — Not sure about a design decision? Ask.

### Join the Conversation

We plan features in the open via PRs with design docs and implementation plans. Browse [open PRs](https://github.com/vertz-dev/vertz/pulls) and leave comments — your perspective on API design, tradeoffs, and developer experience is valuable.

### Code Contributions

We're not accepting code PRs at this stage. The codebase follows a strict workflow (design doc, implementation plan, TDD) and is actively being built by the core team. This will change as the framework matures.

If you're interested in contributing code in the future, the best way to prepare is to follow the project and participate in design discussions.

## Development Setup

Requirements:

- **Node.js 22 or newer**
- **pnpm 10** — the version is pinned in `package.json` (`packageManager: pnpm@10.34.10`). Enable it with `corepack enable`, or install it with `npm i -g pnpm@10` or Volta (`volta install pnpm@10`). An older global pnpm (9.x) breaks the git hooks, so check `pnpm -v` first.

```bash
git clone https://github.com/vertz-dev/vertz.git
cd vertz
pnpm install            # also installs the lefthook git hooks

# Build, type check and test every package (turbo)
pnpm turbo run build typecheck test

# One package
pnpm --filter @vertz/server test
pnpm --filter @vertz/server exec vitest run --coverage

# Lint and format
pnpm exec oxlint packages/
pnpm exec oxfmt --check packages/
```

Tests run on [Vitest](https://vitest.dev). The lefthook `pre-push` hook runs the lint, format, build, typecheck and test gates; don't skip it with `--no-verify`.

## Project Structure

```
packages/
  schema/        # @vertz/schema — validation and type inference
  db/            # @vertz/db — typed ORM and migrations (PostgreSQL, SQLite, D1)
  server/        # @vertz/server — entities, services, access rules, auth
  core/          # @vertz/core — app core and the Node adapter
  errors/        # @vertz/errors — errors as values
  fetch/         # @vertz/fetch — HTTP client used by the generated SDK
  openapi/       # @vertz/openapi — OpenAPI generation
  compiler/      # @vertz/compiler — static analysis
  codegen/       # @vertz/codegen — SDK and type generation
  cli/           # @vertz/cli — the `vertz` command (dev, build, start, codegen, db)
  agents/        # @vertz/agents — agents, tools and workflows
  cloudflare/    # @vertz/cloudflare — Cloudflare Workers adapter
  testing/       # @vertz/testing — typed test client
  vertz/         # vertz — meta-package re-exporting the public packages
  create-vertz*/ # project scaffolding
  mint-docs/     # documentation site (Mintlify)
plans/           # Design docs and implementation plans
```

## Code Conventions

- **TypeScript strict mode** — all strict flags enabled, no `any`
- **oxlint** for linting, **oxfmt** for formatting
- **Strict TDD** — every behavior has a failing test before implementation
- **One PR per feature/phase** — atomic, reviewable changes

## Links

- [README](./README.md) — Project overview
- [Manifesto](./MANIFESTO.md) — Philosophy and design principles
- [Design docs](./plans/) — Architecture and implementation plans
