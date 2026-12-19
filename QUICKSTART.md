# Vertz Quickstart — 5 Minutes to Your First API

Get a working Vertz API running in under 5 minutes. Copy-paste friendly.

## Prerequisites

- Node.js 22+ (Vertz apps run on Node; `vertz dev` uses it for the dev server)
- That's it!

## Step 1: Create Your App

```bash
npm create vertz@latest my-app
cd my-app
```

This creates a new Vertz project with:

- An API server (`src/server.ts`)
- SQLite database (through `better-sqlite3`) that the dev server keeps in sync with your schema
- A tasks CRUD entity with access rules
- A typed SDK generated from your entities
- TypeScript and Vitest configured

## Step 2: Install Dependencies

```bash
npm install
```

## Step 3: Start the Dev Server

```bash
npm run dev
```

The API is served at `http://localhost:3000/api`. On every change the dev server restarts the
app, regenerates the SDK and, before the restart, adds new tables and columns to the database
(it never drops or alters existing ones).

## Step 4: Test the API

Open another terminal and try:

```bash
# List tasks
curl http://localhost:3000/api/tasks

# Create a task
curl -X POST http://localhost:3000/api/tasks \
  -H 'Content-Type: application/json' \
  -d '{"title":"Learn Vertz"}'

# List tasks again — your new task is there
curl http://localhost:3000/api/tasks
```

## What You Got

```
my-app/
├── src/
│   ├── server.ts                  # Default-exports createServer({ entities, db })
│   ├── main.ts                    # Custom host: imports the app and calls listen()
│   ├── schema.ts                  # Tables (d.table()) and models (d.model())
│   ├── db.ts                      # Database client (SQLite, creates missing tables on start)
│   ├── env.ts                     # Validated environment variables (createEnv())
│   └── entities/
│       └── tasks.entity.ts        # Tasks entity with CRUD access rules
├── vertz.config.ts                # Codegen config + the database `vertz dev` / `vertz db` manage
├── .env                           # PORT=3000
├── CLAUDE.md                      # Notes for AI coding agents
├── package.json                   # dev / build / start / codegen / test (Vitest) scripts
└── tsconfig.json
```

The typed SDK is generated into `.vertz/generated/` (`npm run codegen` regenerates it).

## Step 5: Add a New Entity

Add a table to the schema. Open `src/schema.ts` and add:

```typescript
// Add a new table ↓
export const notesTable = d.table('notes', {
  id: d.uuid().primary(),
  content: d.text(),
  createdAt: d.timestamp().default('now').readOnly(),
});

export const notesModel = d.model(notesTable);
```

Add the model to `src/db.ts`:

```typescript
export const db = createDb({
  models: { tasks: tasksModel, notes: notesModel },
  // ...
});
```

Create the entity at `src/entities/notes.entity.ts`:

```typescript
import { entity, rules } from 'vertz/server';
import { notesModel } from '../schema';

export const notes = entity('notes', {
  model: notesModel,
  access: {
    list: rules.public,
    get: rules.public,
    create: rules.public,
    update: rules.public,
    delete: rules.public,
  },
});
```

Register it in `src/server.ts`:

```typescript
import { createServer } from 'vertz/server';
import { db } from './db';
import { notes } from './entities/notes.entity'; // ← Add this
import { tasks } from './entities/tasks.entity';

export default createServer({
  entities: [tasks, notes], // ← Add notes here
  db,
});
```

The dev server picks up the change, creates the `notes` table and regenerates the SDK. Test it:

```bash
curl -X POST http://localhost:3000/api/notes \
  -H 'Content-Type: application/json' \
  -d '{"content":"My first note"}'

curl http://localhost:3000/api/notes
```

## Next Steps

You now have:

- A type-safe API with an auto-generated SDK and OpenAPI spec
- A SQLite database the dev server keeps in sync with your schema
- Declarative access rules on every entity

**Learn more:**

- [Vision & Principles](./VISION.md)
- [Contributing Guide](./CONTRIBUTING.md)

---

**Something not working?** [Open an issue](https://github.com/vertz-dev/vertz/issues/new) — we'll fix it fast.
