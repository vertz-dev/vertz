# Vertz

**If it builds, it works.** The backend TypeScript framework where types flow from the database to every API consumer.

Define your schema once — get a typed database layer, a typed REST API with auto-generated OpenAPI, and a typed client SDK.

```
d.table()  →  entity()  →  createServer()  →  vertz codegen
 schema        CRUD API       serve it          typed SDK
```

## Install

```bash
npm install vertz
```

Import what you need via subpath exports:

```typescript
import { createServer } from 'vertz/server';
import { s } from 'vertz/schema';
import { createDb } from 'vertz/db';
import { createTestClient } from 'vertz/testing';
```

One dependency. Tree-shakeable. No barrel file — every import is explicit.

## Available subpaths

| Subpath            | Package             |
| ------------------ | ------------------- |
| `vertz/server`     | `@vertz/server`     |
| `vertz/schema`     | `@vertz/schema`     |
| `vertz/db`         | `@vertz/db`         |
| `vertz/testing`    | `@vertz/testing`    |
| `vertz/fetch`      | `@vertz/fetch`      |
| `vertz/errors`     | `@vertz/errors`     |
| `vertz/cloudflare` | `@vertz/cloudflare` |

## Documentation

Full guides, API reference, and examples at **[vertz.dev](https://vertz.dev)** (coming soon).

- [GitHub](https://github.com/vertz-dev/vertz) — source code and issues
- [Manifesto](https://github.com/vertz-dev/vertz/blob/main/MANIFESTO.md) — what we believe and why
- [Vision](https://github.com/vertz-dev/vertz/blob/main/VISION.md) — the 8 principles behind every decision

## License

MIT
