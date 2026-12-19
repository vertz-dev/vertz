# Integration Test Safety — Preventing CI Hangs

## The Problem

Tests that spin up real servers (e.g., `app.listen()` or `node:http` `createServer()`), child processes, WebSocket connections, or file watchers can hang on CI runners. The event loop stays alive because of unclosed resources, unresolved Promises, or cleanup that only runs on the happy path, and Vitest never exits.

## Rules

### 1. Every async resource must be closed in `afterEach`, not in the test body

```ts
// WRONG — handle.close() only runs if assertions pass
it('lists tasks', async () => {
  const handle = await app.listen(0);
  const res = await fetch(`http://localhost:${handle.port}/api/tasks`);
  expect(res.status).toBe(200);
  await handle.close(); // skipped if the assertion throws
});

// RIGHT — track resources for cleanup
let handle: ServerHandle | null = null;
const openWebSockets: WebSocket[] = [];

afterEach(async () => {
  for (const ws of openWebSockets) ws.close();
  openWebSockets.length = 0;
  if (handle) { await handle.close(); handle = null; }
});

it('lists tasks', async () => {
  handle = await app.listen(0);
  const res = await fetch(`http://localhost:${handle.port}/api/tasks`);
  expect(res.status).toBe(200);
});
```

### 2. Every Promise-based wait must have a timeout

```ts
// WRONG — hangs forever if the message never arrives
const msg = new Promise<string>((resolve) => {
  ws.onmessage = (e) => resolve(e.data);
});

// RIGHT — reject after timeout
function waitForMessage(ws: WebSocket, timeoutMs = 5000): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS message timeout')), timeoutMs);
    ws.onmessage = (e) => {
      clearTimeout(timer);
      resolve(typeof e.data === 'string' ? e.data : '');
    };
  });
}
```

The same applies to waiting for a child process to print "listening", for a port to open, or for a file to appear.

### 3. Never fire-and-forget async operations in handlers

If a message handler, child-process callback or watcher callback triggers async work, either:
- Await it, or
- Track it so `stop()` can wait for completion, or
- Guard it with a `stopped` flag check before doing I/O

### 4. File watchers need a stopped-state guard

```ts
// WRONG — watcher callback runs after stop()
srcWatcher = watch(srcDir, { recursive: true }, (_event, filename) => {
  rebuild(); // may do file I/O, spawn processes, etc.
});

// RIGHT — check stopped flag
srcWatcher = watch(srcDir, { recursive: true }, (_event, filename) => {
  if (stopped) return;
  rebuild();
});
```

### 5. `stop()` must close ALL resources, not just the server

When implementing a `stop()` method:
- Close file watchers
- Kill child processes and wait for them to exit (SIGTERM, then SIGKILL after a timeout)
- Clear WebSocket client sets
- Cancel pending timers (setTimeout, setInterval)
- Cancel pending debounce timers
- Clear in-flight Promises or set a flag to short-circuit them

### 6. Integration tests that start real servers go in `.local.ts` files

Tests that start a real server on a real port, spawn the CLI or a dev server as a child process, create WebSocket connections, or use file watchers are **local-only**. They don't run in CI because:
- CI runners have stricter process exit semantics
- Port binding, child-process and WebSocket teardown can race with Vitest's worker shutdown
- File watcher events are non-deterministic across OS/CI environments

Name these files `*.local.ts` (not `.test.ts`). Vitest's default `include` only matches `*.test.ts`, so a positional path alone won't run them. Give them their own config and a `test:integration` script (see `packages/cli/vitest.integration.config.ts`):

```ts
// vitest.integration.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['src/**/*.local.ts'], environment: 'node', testTimeout: 120_000 },
});
```

```json
"test:integration": "vitest run --config vitest.integration.config.ts"
```

### 7. Environment variables must be cleaned up in `afterEach`

```ts
// WRONG — only cleaned in beforeEach, leaks after last test
beforeEach(() => { delete process.env.MY_VAR; });

// RIGHT — clean in afterEach too (or use vi.stubEnv + vi.unstubAllEnvs)
afterEach(() => { delete process.env.MY_VAR; });
```

### 8. Use OS-assigned ports (port 0) or random high ports

```ts
// Avoid hardcoded ports — they collide in parallel test runs
const handle = await app.listen(0);
const port = handle.port;
```

## Quick Checklist

Before merging integration tests, verify:
- [ ] All WebSocket connections closed in `afterEach` (not just in test body)
- [ ] All `new Promise()` waits have timeouts
- [ ] All servers (`app.listen()` handles, `node:http` servers) closed in `afterEach`
- [ ] All child processes killed and awaited in `afterEach`
- [ ] All file watchers closed in `afterEach`
- [ ] No `process.env` leaks between tests
- [ ] Tests that need real servers use `.local.ts` extension and their own Vitest config
- [ ] No fire-and-forget `async` calls in handlers
