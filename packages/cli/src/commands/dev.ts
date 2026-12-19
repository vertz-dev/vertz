/**
 * Vertz Dev Command
 *
 * Runs the app on Node with a CLI-owned loop (`dev-server/dev-loop.ts`): it watches the
 * project, reruns codegen on every change, rebuilds the server entry with esbuild and swaps
 * in a fresh `node --enable-source-maps` server process that serves the app's default
 * export through the `@vertz/core` Node adapter (the same path as `vertz start`).
 */

import { fileURLToPath } from 'node:url';
import { err, ok, type Result } from '@vertz/errors';
import { detectAppType } from '../dev-server/app-detector';
import { createNodeDevLoop, type NodeDevLoopOptions } from '../dev-server/dev-deps';
import type { DevLoop } from '../dev-server/dev-loop';
import { findProjectRoot } from '../utils/paths';

export interface DevCommandOptions {
  /** Default: the PORT environment variable, else 3000. 0 picks a free port. */
  port?: number;
  /** Default: localhost. */
  host?: string;
  verbose?: boolean;
}

export interface DevActionDeps {
  createNodeDevLoop(options: NodeDevLoopOptions): Promise<DevLoop>;
  onShutdown(stop: () => Promise<void>): void;
}

/** The parts of `process` the shutdown handlers use. */
export interface ShutdownProcess {
  on(event: 'SIGINT' | 'SIGTERM' | 'SIGHUP', listener: () => void): unknown;
  exit(code: number): void;
}

/**
 * Stop on SIGINT / SIGTERM / SIGHUP, then exit 0. A second signal while stopping exits 1
 * right away (a second Ctrl-C never waits on a slow codegen run).
 */
export function installShutdownHandlers(
  stop: () => Promise<void>,
  proc: ShutdownProcess = process,
): void {
  let shuttingDown = false;
  const onSignal = () => {
    if (shuttingDown) {
      proc.exit(1);
      return;
    }
    shuttingDown = true;
    console.log('\n[vertz] Shutting down…');
    stop().then(
      () => proc.exit(0),
      (error: unknown) => {
        console.error('[vertz] Shutdown failed:', error);
        proc.exit(1);
      },
    );
  };
  proc.on('SIGINT', onSignal);
  proc.on('SIGTERM', onSignal);
  proc.on('SIGHUP', onSignal);
}

const defaultDeps: DevActionDeps = {
  createNodeDevLoop,
  onShutdown: installShutdownHandlers,
};

/** `dist/dev-child.js`: the CLI is bundled into `dist/`, so it sits next to this code. */
function devChildScript(): string {
  return fileURLToPath(new URL('./dev-child.js', import.meta.url));
}

/**
 * Run the dev command
 */
export async function devAction(
  options: DevCommandOptions = {},
  deps: DevActionDeps = defaultDeps,
): Promise<Result<void, Error>> {
  const { port = Number(process.env.PORT) || 3000, host = 'localhost', verbose = false } = options;

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return err(new Error(`Invalid port: ${port}`));
  }

  const projectRoot = findProjectRoot(process.cwd());
  if (!projectRoot) {
    return err(new Error('Could not find project root. Are you in a Vertz project?'));
  }

  let serverEntry: string;
  try {
    serverEntry = detectAppType(projectRoot).serverEntry;
  } catch (error) {
    return err(error instanceof Error ? error : new Error(String(error)));
  }

  let loop: DevLoop;
  try {
    loop = await deps.createNodeDevLoop({
      projectRoot,
      entry: serverEntry,
      port,
      host,
      verbose,
      childScript: devChildScript(),
    });
  } catch (error) {
    return err(error instanceof Error ? error : new Error(String(error)));
  }

  deps.onShutdown(() => loop.stop());
  await loop.start();
  return ok(undefined);
}
