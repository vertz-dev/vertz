/**
 * The `vertz dev` server process (built to `dist/dev-child.js`).
 *
 * The dev loop forks this script with `node --enable-source-maps` after each successful
 * build. It imports the bundled server entry (`VERTZ_DEV_ENTRY`), serves its default
 * export the same way `vertz start` does (`listenApp`), and tells the parent the port it
 * bound over IPC. It closes the server on SIGTERM / SIGINT and when the parent goes away,
 * also while the entry is still loading.
 */

import { pathToFileURL } from 'node:url';
import type { Result } from '@vertz/errors';
import { type ListeningApp, listenApp, loadImmediateCloseAdapter } from '../commands/serve-shared';

/** Message sent to the parent once the server listens. */
export interface DevChildReadyMessage {
  type: 'ready';
  port: number;
}

/** The parts of `process` the server process uses. */
export interface DevChildProcess {
  env: Record<string, string | undefined>;
  send?: (message: DevChildReadyMessage) => unknown;
  once(event: 'SIGTERM' | 'SIGINT' | 'disconnect', listener: () => void): unknown;
  exit(code: number): void;
}

export interface DevChildDeps {
  importModule(url: string): Promise<{ default?: unknown }>;
  listen(
    mod: { default?: unknown },
    options: { port: number; host: string },
  ): Promise<Result<ListeningApp, Error>>;
}

export const devChildDeps: DevChildDeps = {
  importModule: (url) => import(url),
  // Same serve path as `vertz start`, but a restart must not wait for open responses
  // (an SSE stream or a long poll would hold the old server for the whole drain window):
  // close() cuts every connection at once.
  listen: (mod, options) => listenApp(mod, options, loadImmediateCloseAdapter),
};

export async function runDevChild(
  proc: DevChildProcess = process,
  deps: DevChildDeps = devChildDeps,
): Promise<void> {
  const entry = proc.env.VERTZ_DEV_ENTRY;
  if (!entry) {
    console.error('[vertz] VERTZ_DEV_ENTRY is not set.');
    proc.exit(1);
    return;
  }
  const port = Number(proc.env.VERTZ_DEV_PORT ?? 0);
  const host = proc.env.VERTZ_DEV_HOST ?? 'localhost';

  // Registered before the entry is imported: a server that never finishes booting (a
  // top-level await that never settles) must still stop when the dev loop replaces it or
  // the CLI goes away, instead of being left running.
  let listening: ListeningApp | undefined;
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    if (!listening) {
      proc.exit(0);
      return;
    }
    listening.close().then(
      () => proc.exit(0),
      (error: unknown) => {
        console.error('[vertz] Failed to close the server:', error);
        proc.exit(1);
      },
    );
  };
  proc.once('SIGTERM', shutdown);
  proc.once('SIGINT', shutdown);
  proc.once('disconnect', shutdown);

  let mod: { default?: unknown };
  try {
    mod = await deps.importModule(pathToFileURL(entry).href);
  } catch (error) {
    // The error object keeps its source-mapped stack (the parent runs us with
    // --enable-source-maps), so the user sees the TypeScript file and line.
    console.error('[vertz] Failed to load the server:', error);
    proc.exit(1);
    return;
  }
  if (closing) return;

  const result = await deps.listen(mod, { port, host });
  if (!result.ok) {
    console.error(`[vertz] ${result.error.message}`);
    proc.exit(1);
    return;
  }
  // Already exiting: the process ends with the server.
  if (closing) return;
  listening = result.data;

  proc.send?.({ type: 'ready', port: listening.port });
}

// Run only when forked by the dev loop (never when imported by tests).
if (process.env.VERTZ_DEV_ENTRY && typeof process.send === 'function') {
  void runDevChild();
}
