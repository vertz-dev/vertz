/**
 * `vertz dev` end to end (local only: real processes, a real port and a real file watcher).
 *
 * Scaffolds the create-vertz-app starter into a temp dir, runs the built CLI
 * (`dist/vertz.js dev`), edits files and watches the server, the database schema sync and
 * codegen react, then stops it with SIGINT and checks the port is free.
 *
 * Needs the built CLI: `pnpm --filter @vertz/cli build`, then `pnpm --filter @vertz/cli test:integration`.
 */

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type ChildProcess, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { scaffold } from '@vertz/create-vertz-app';

const CLI_ROOT = resolve(import.meta.dirname, '../../..');
const CLI_BIN = join(CLI_ROOT, 'dist', 'vertz.js');
const VERTZ_PACKAGE = resolve(CLI_ROOT, '../vertz');

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Poll `check` until it returns a value (not undefined) or the timeout passes. */
async function poll<T>(
  label: string,
  check: () => Promise<T | undefined> | T | undefined,
  timeoutMs: number,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs}ms: ${label}`);
    await sleep(10);
  }
}

async function getStatus(url: string): Promise<number | undefined> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    await response.body?.cancel();
    return response.status;
  } catch {
    return undefined;
  }
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null) {
      resolve(child.exitCode);
      return;
    }
    const timer = setTimeout(
      () => reject(new Error('Timed out waiting for vertz dev to exit')),
      timeoutMs,
    );
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

function canListen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

describe('Feature: vertz dev on Node (end to end)', () => {
  let tmp: string | undefined;
  let dev: ChildProcess | undefined;
  let output = '';

  beforeAll(() => {
    if (!existsSync(CLI_BIN) || !existsSync(join(CLI_ROOT, 'dist', 'dev-child.js'))) {
      throw new Error('Build the CLI first: pnpm --filter @vertz/cli build');
    }
  });

  afterEach(() => {
    if (dev && dev.exitCode === null && dev.signalCode === null) dev.kill('SIGKILL');
    dev = undefined;
    if (tmp) rmSync(tmp, { recursive: true, force: true });
    tmp = undefined;
    output = '';
  });

  describe('Given the create-vertz-app starter', () => {
    it('then it serves the API, restarts on edits, syncs new columns, regenerates code and frees the port on SIGINT', async () => {
      tmp = mkdtempSync(join(tmpdir(), 'vertz-dev-e2e-'));
      await scaffold(tmp, { projectName: 'app', template: 'api' });
      const app = join(tmp, 'app');
      mkdirSync(join(app, 'node_modules'));
      symlinkSync(VERTZ_PACKAGE, join(app, 'node_modules', 'vertz'), 'dir');

      const coldStart = performance.now();
      dev = spawn(process.execPath, [CLI_BIN, 'dev', '--port', '0', '--host', '127.0.0.1'], {
        cwd: app,
        env: { ...process.env, PORT: undefined, NODE_ENV: undefined },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      dev.stdout?.on('data', (chunk: Buffer) => {
        output += chunk.toString();
      });
      dev.stderr?.on('data', (chunk: Buffer) => {
        output += chunk.toString();
      });

      // 1. The server comes up on a free port and serves the entity route.
      const baseUrl = await poll(
        `server URL in output:\n${output}`,
        () => output.match(/running at (http:\/\/127\.0\.0\.1:\d+)/)?.[1],
        30_000,
      );
      const port = Number(new URL(baseUrl).port);
      expect(await getStatus(`${baseUrl}/api/tasks`)).toBe(200);
      const coldStartMs = Math.round(performance.now() - coldStart);

      // 2. The first codegen run writes the generated client and OpenAPI spec.
      const openapiPath = join(app, '.vertz', 'generated', 'openapi.json');
      await poll('initial codegen', () => (existsSync(openapiPath) ? true : undefined), 30_000);

      // 3. Editing an entity restarts the server with the new access rule.
      const entityPath = join(app, 'src', 'entities', 'tasks.entity.ts');
      const entitySource = readFileSync(entityPath, 'utf-8');
      const editedAt = performance.now();
      writeFileSync(
        entityPath,
        entitySource.replace('list: rules.public', 'list: rules.authenticated()'),
      );
      const deniedStatus = await poll(
        'GET /api/tasks denied after the entity edit',
        async () => {
          const status = await getStatus(`${baseUrl}/api/tasks`);
          return status !== undefined && status !== 200 ? status : undefined;
        },
        15_000,
      );
      const restartMs = Math.round(performance.now() - editedAt);
      expect([401, 403]).toContain(deniedStatus);

      // 4. Editing src/schema.ts (not an *.entity.ts file) regenerates code from the new source.
      const schemaPath = join(app, 'src', 'schema.ts');
      writeFileSync(
        schemaPath,
        readFileSync(schemaPath, 'utf-8').replace(
          'title: d.text().min(1),',
          'title: d.text().min(1),\n  notes: d.text().nullable(),',
        ),
      );
      await poll(
        'openapi.json mentions the new notes column',
        () => (readFileSync(openapiPath, 'utf-8').includes('"notes"') ? true : undefined),
        15_000,
      );

      // 5. The restart added the column to the existing tasks table (no `vertz db push`):
      //    creating a task with notes works and returns them.
      const created = await poll(
        'POST /api/tasks with notes returns 201',
        async () => {
          try {
            const response = await fetch(`${baseUrl}/api/tasks`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ title: 'With notes', notes: 'synced' }),
              signal: AbortSignal.timeout(2000),
            });
            const body: unknown = await response.json();
            return response.status === 201 ? body : undefined;
          } catch {
            return undefined;
          }
        },
        15_000,
      );
      expect(created).toMatchObject({ title: 'With notes', notes: 'synced' });
      expect(output).toContain('Database schema synced: added tasks.notes');

      // 6. A syntax error keeps the previous server running and prints the build error.
      writeFileSync(entityPath, `${readFileSync(entityPath, 'utf-8')}\nexport const broken = ;\n`);
      await poll(
        'build error in output',
        () =>
          output.includes('Build failed; the previous server is still running.') ? true : undefined,
        15_000,
      );
      expect(output).toContain('tasks.entity.ts');
      expect(await getStatus(`${baseUrl}/api/tasks`)).toBe(deniedStatus);

      // 7. SIGINT stops the CLI and its server process, and frees the port.
      dev.kill('SIGINT');
      expect(await waitForExit(dev, 10_000)).toBe(0);
      expect(await canListen(port)).toBe(true);

      console.log(
        `[dev.local] cold start ${coldStartMs}ms, restart after entity edit ${restartMs}ms`,
      );
    });
  });
});
