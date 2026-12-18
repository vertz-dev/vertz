# @vertz/cloudflare

Cloudflare Workers adapter for Vertz — deploy a Vertz API to the edge.

## Features

- **Lazy initialization** — App factory receives env bindings (D1, KV, secrets), called once per isolate
- **API routing** — Requests under the API prefix go to your app; every other path returns a 404 JSON response
- **Security headers** — Standard security headers on every response (on by default)

## Installation

```bash
npm install @vertz/cloudflare
```

## Quick Start

```typescript
import { createHandler } from '@vertz/cloudflare';

const app = createServer({
  /* ... */
});

export default createHandler(app, { apiPrefix: '/api' });
```

## With Worker Bindings

```typescript
import { createHandler } from '@vertz/cloudflare';

export default createHandler({
  app: (env) =>
    createServer({
      entities: schema,
      db: createDb({ d1: env.DB }),
    }),
  apiPrefix: '/api', // defaults to the app's apiPrefix, then '/api'
  securityHeaders: true, // default
});
```

## License

MIT
