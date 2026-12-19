// ── LLM rules templates ───────────────────────────────────

/**
 * CLAUDE.md — project-level instructions for LLMs
 */
export function claudeMdTemplate(projectName: string): string {
  return `# ${projectName}

A TypeScript API built with [Vertz](https://vertz.dev).

## Stack

- Runtime: Node.js 22+
- Framework: Vertz (backend TypeScript)
- Language: TypeScript (strict mode)
- Docs: https://docs.vertz.dev

## Development

\`\`\`bash
npm install          # Install dependencies (or your package manager's equivalent)
npm run dev          # Start dev server (API at http://localhost:3000/api)
npm run build        # Production build
npm start            # Serve the production build
npm run codegen      # Regenerate the typed SDK in .vertz/generated/
npm test             # Run tests (Vitest)
\`\`\`

The dev server reruns codegen on every change and, before each restart, adds new tables and
columns to the dev database (it never drops or alters existing ones).

## Project Layout

- \`src/server.ts\` — the app: default-exports \`createServer({ entities, db })\`. Hosts (\`npm run dev\`, \`npm start\`, Cloudflare) import it.
- \`src/main.ts\` — custom host: imports the app and calls \`listen()\` (not needed for \`npm run dev\`)
- \`src/schema.ts\` — tables (\`d.table()\`) and models (\`d.model()\`)
- \`src/db.ts\` — database client (\`createDb()\`)
- \`src/entities/\` — entities, one per \`.entity.ts\` file
- \`src/env.ts\` — validated environment variables (\`createEnv()\`)

## Conventions

- See \`.claude/rules/\` for API development conventions
- Refer to https://docs.vertz.dev for full framework documentation
- Entity files use the \`.entity.ts\` suffix
- Register every entity in \`src/server.ts\`

## Generated Artifacts

Every entity gets REST endpoints under \`/api/<entity>\`, an OpenAPI 3.1 spec,
and a fully typed TypeScript SDK generated at \`.vertz/generated/\` (\`npm run codegen\`).
API consumers should use the generated SDK instead of hand-written \`fetch()\` wrappers.

## Common Mistakes

- **DON'T** use \`() => true\` for entity access rules — use \`rules.public\` from \`vertz/server\`. Descriptors are serializable and inspectable; callbacks are opaque.
- **DON'T** call \`listen()\` in \`src/server.ts\` — default-export the server and let the host serve it.
- **DON'T** use \`.references()\` on columns for foreign keys — use \`d.ref.one()\` on models instead.
- **DON'T** hand-write schemas for CRUD — list/get/create/update/delete derive them from the model.

## Configuration (vertz.config.ts)

Valid compiler fields: \`sourceDir\`, \`outputDir\`, \`schemas\`, \`openapi\`, \`validation\`.
Do NOT add \`entryFile\` — it is not a valid config option.
The \`db\` export (\`dialect\`, \`url\`, \`schema\`) is the database the \`vertz db\` commands and the dev server manage.
`;
}

/**
 * .claude/rules/api-development.md — API conventions for LLMs
 */
export function apiDevelopmentRuleTemplate(): string {
  return `# API Development

## Imports

All Vertz packages are available through the \`vertz\` meta-package:

\`\`\`ts
import { createServer, entity, createEnv } from 'vertz/server';
import { s } from 'vertz/schema';
import { d } from 'vertz/db';
\`\`\`

## Defining Tables and Models

Use \`d.table()\` to define database tables and \`d.model()\` to create a typed model:

\`\`\`ts
import { d } from 'vertz/db';

export const postsTable = d.table('posts', {
  id: d.uuid().primary(),
  title: d.text(),
  body: d.text(),
  published: d.boolean().default(false),
  authorId: d.uuid(),
  createdAt: d.timestamp().default('now').readOnly(),
  updatedAt: d.timestamp().autoUpdate().readOnly(),
});

export const postsModel = d.model(postsTable);
\`\`\`

### Field Types

- \`d.uuid()\` — UUID field
- \`d.text()\` — Text/string field
- \`d.boolean()\` — Boolean field
- \`d.integer()\` — Integer field
- \`d.timestamp()\` — Timestamp field

### Field Modifiers

- \`.primary()\` — Primary key
- \`.default(value)\` — Default value (\`'now'\` for timestamps)
- \`.readOnly()\` — Not writable via API
- \`.autoUpdate()\` — Auto-set on update (timestamps)
- \`.unique()\` — Unique constraint

## Defining Entities

Entities define your API resources. Each entity gets automatic CRUD endpoints.
Entity files go in \`src/entities/\` with the \`.entity.ts\` suffix.

\`\`\`ts
import { entity, rules } from 'vertz/server';
import { postsModel } from '../schema';

export const posts = entity('posts', {
  model: postsModel,
  access: {
    list: rules.public,
    get: rules.public,
    create: rules.public,
    update: rules.public,
    delete: rules.public,
  },
});
\`\`\`

### Access Rules

Use \`rules.*\` descriptors from \`vertz/server\` — never callback functions.

| Rule | Description |
| ---- | ----------- |
| \`rules.public\` | No authentication required |
| \`rules.authenticated()\` | User must be logged in |
| \`rules.entitlement('name')\` | User has this entitlement |
| \`rules.where({ field: rules.user.id })\` | Row-level condition |
| \`rules.all(r1, r2)\` | All rules must pass (AND) |
| \`rules.any(r1, r2)\` | Any rule must pass (OR) |

Operations without access rules don't generate routes (deny-by-default).
Always use descriptors — never callback functions. Descriptors are serializable and inspectable; callbacks are opaque.

### Entity Operations

Each entity automatically provides these operations:

| Operation | HTTP                    | Description                    |
| --------- | ----------------------- | ------------------------------ |
| \`list\`    | GET /api/<entity>       | List with filtering/pagination |
| \`get\`     | GET /api/<entity>/:id   | Get by ID                      |
| \`create\`  | POST /api/<entity>      | Create new record              |
| \`update\`  | PATCH /api/<entity>/:id | Update existing record         |
| \`delete\`  | DELETE /api/<entity>/:id| Delete record                  |

## Server

\`src/server.ts\` default-exports the app. It never calls \`listen()\` — the host
(\`npm run dev\`, \`npm start\`, Cloudflare, or the custom host in \`src/main.ts\`) serves it.
Register every entity here:

\`\`\`ts
import { createServer } from 'vertz/server';
import { db } from './db';
import { posts } from './entities/posts.entity';

export default createServer({
  entities: [posts],
  db,
});
\`\`\`

## Auto-Generated SDK

Entities and services generate a typed TypeScript SDK at \`.vertz/generated/\`
(\`npm run codegen\`, also run automatically by \`npm run dev\`). Share it with API consumers:

\`\`\`ts
// Entity CRUD — auto-generated from entity('posts', ...)
api.posts.list();
api.posts.get(id);
api.posts.create({ title: 'Hello' });
api.posts.update(id, { title: 'Updated' });
api.posts.delete(id);
\`\`\`

## Environment Variables

Use \`createEnv\` for validated, typed environment variables:

\`\`\`ts
import { createEnv } from 'vertz/server';
import { s } from 'vertz/schema';

export const env = createEnv({
  schema: s.object({
    PORT: s.coerce.number().default(3000),
  }),
});
\`\`\`

## Schemas for Custom Actions

Standard CRUD operations (list, get, create, update, delete) derive their schemas automatically
from the model — you don't need to define schemas for them.

Use \`s.*\` builders only when defining **custom actions** on entities:

\`\`\`ts
import { s } from 'vertz/schema';

const CompleteTaskInput = s.object({
  note: s.string().optional(),
  completedAt: s.date(),
});

type CompleteTaskInput = s.infer<typeof CompleteTaskInput>;
\`\`\`

### Common Schema Types

- \`s.string()\` — String with \`.min()\`, \`.max()\`, \`.email()\`, \`.uuid()\`, \`.url()\`
- \`s.number()\` — Number with \`.int()\`, \`.min()\`, \`.max()\`, \`.positive()\`
- \`s.boolean()\` — Boolean
- \`s.date()\` — Date
- \`s.enum([...])\` — Enum from literal values
- \`s.array(schema)\` — Array of schema type
- \`s.object({...})\` — Object with typed fields
- \`.optional()\` — Makes any field optional
- \`.default(value)\` — Provides a default value
`;
}

// ── Config file templates ──────────────────────────────────

/**
 * Package.json template — vertz meta-package + CLI scripts.
 * `@vertz/fetch` and `@vertz/schema` are direct dependencies because the generated SDK
 * (`.vertz/generated`) imports them, so API consumers can use it without `vertz`.
 * `better-sqlite3` is the SQLite driver `src/db.ts` needs on Node; `@vertz/db` only lists
 * it as an optional peer dependency.
 */
export function packageJsonTemplate(projectName: string): string {
  const pkg = {
    name: projectName,
    version: '0.1.0',
    type: 'module',
    license: 'MIT',
    scripts: {
      dev: 'vertz dev',
      build: 'vertz build',
      start: 'vertz start',
      test: 'vitest run --passWithNoTests',
      codegen: 'vertz codegen',
    },
    dependencies: {
      '@vertz/fetch': '^0.2.0',
      '@vertz/schema': '^0.2.0',
      'better-sqlite3': '^12.6.2',
      vertz: '^0.2.0',
    },
    devDependencies: {
      '@vertz/cli': '^0.2.0',
      typescript: '^5.8.0',
      vitest: '^4.1.4',
    },
    // pnpm 10 skips dependency install scripts unless they are allowed here. better-sqlite3
    // builds its native binding in one (no binding = every query fails); esbuild's checks
    // its platform binary. npm and yarn ignore this field.
    pnpm: {
      onlyBuiltDependencies: ['better-sqlite3', 'esbuild'],
    },
  };

  return JSON.stringify(pkg, null, 2);
}

/**
 * Tsconfig.json template
 */
export function tsconfigTemplate(): string {
  const tsconfig = {
    compilerOptions: {
      esModuleInterop: true,
      module: 'ESNext',
      moduleResolution: 'bundler',
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      target: 'ES2022',
    },
    include: ['src'],
  };

  return JSON.stringify(tsconfig, null, 2);
}

/**
 * vertz.config.ts template — codegen config and the database the CLI manages
 */
export function vertzConfigTemplate(): string {
  return `/** @type {import('@vertz/compiler').VertzConfig} */
export default {};

/** @type {import('@vertz/codegen').CodegenConfig} */
export const codegen = {
  generators: ['typescript'],
};

/**
 * The database for the \`vertz db\` commands. \`vertz dev\` also uses it to add new tables
 * and columns before each restart. Keep \`url\` in sync with \`path\` in src/db.ts.
 */
export const db = {
  dialect: 'sqlite',
  url: '.vertz/data/app.db',
  schema: './src/schema.ts',
};
`;
}

/**
 * .env template
 */
export function envTemplate(): string {
  return `PORT=3000
`;
}

/**
 * .env.example template
 */
export function envExampleTemplate(): string {
  return `PORT=3000
`;
}

/**
 * .gitignore template
 */
export function gitignoreTemplate(): string {
  return `# Dependencies
node_modules/

# Build outputs
dist/
.vertz/

# Environment
.env
.env.local
.env.*.local

# Database
*.db

# IDE
.idea/
.vscode/
*.swp
*.swo

# OS
.DS_Store
Thumbs.db

# Logs
*.log
`;
}

// ── Source file templates ───────────────────────────────────

/**
 * src/env.ts — validated environment variables
 */
export function envModuleTemplate(): string {
  return `import { createEnv } from 'vertz/server';
import { s } from 'vertz/schema';

export const env = createEnv({
  schema: s.object({
    PORT: s.coerce.number().default(3000),
  }),
});
`;
}

/**
 * src/server.ts — the app: default-exports createServer() (no listen).
 * `vertz dev`, `vertz build` and the Cloudflare worker entry import this module.
 */
export function serverTemplate(): string {
  return `import { createServer } from 'vertz/server';
import { db } from './db';
import { tasks } from './entities/tasks.entity';

export default createServer({
  entities: [tasks],
  db,
});
`;
}

/**
 * src/main.ts — custom host: listens with the default-exported app
 */
export function mainTemplate(): string {
  return `import app from './server';
import { env } from './env';

app.listen(env.PORT);
`;
}

/**
 * src/schema.ts — tasks table + model
 */
export function schemaTemplate(): string {
  return `import { d } from 'vertz/db';

export const tasksTable = d.table('tasks', {
  id: d.uuid().primary(),
  title: d.text().min(1),
  completed: d.boolean().default(false),
  createdAt: d.timestamp().default('now').readOnly(),
  updatedAt: d.timestamp().autoUpdate().readOnly(),
});

export const tasksModel = d.model(tasksTable);
`;
}

/**
 * src/db.ts — createDb with local SQLite and autoApply migrations
 */
export function dbTemplate(): string {
  return `import { createDb } from 'vertz/db';
import { tasksModel } from './schema';

export const db = createDb({
  models: { tasks: tasksModel },
  dialect: 'sqlite',
  path: '.vertz/data/app.db',
  migrations: { autoApply: true },
});
`;
}

/**
 * src/entities/tasks.entity.ts — entity with CRUD access
 */
export function tasksEntityTemplate(): string {
  return `import { entity, rules } from 'vertz/server';
import { tasksModel } from '../schema';

export const tasks = entity('tasks', {
  model: tasksModel,
  access: {
    list: rules.public,
    get: rules.public,
    create: rules.public,
    update: rules.public,
    delete: rules.public,
  },
});
`;
}
