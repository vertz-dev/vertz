/**
 * `vertz dev` for Cloudflare projects: runs the project's own `wrangler dev` (which bundles
 * and reloads the Worker itself) and only the codegen watcher beside it.
 *
 * When wrangler exits on its own (a config error, or workerd dying on a reload, e.g. with
 * SQLITE_BUSY on the local D1 state), `vertz dev` reports it and exits with wrangler's
 * code instead of restarting it: the cause can't be told apart from the outside, and an
 * automatic restart would loop on config errors and hide a broken local state.
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { err, ok, type Result } from '@vertz/errors';
import {
  consoleLogger,
  createCodegenOnlyLoop,
  type SupervisedChild,
  superviseChild,
} from './dev-deps';
import type { DevLogger, DevLoop } from './dev-loop';

/** wrangler gets longer than the Node server to shut down workerd. */
const WRANGLER_STOP_TIMEOUT_MS = 5000;

/**
 * Resolve the project's wrangler CLI script: the nearest `node_modules/wrangler` from the
 * project root up (a monorepo may hoist it). Looked up on disk rather than with
 * `require.resolve`, which also searches NODE_PATH and global folders, and read from the
 * `bin` field because `wrangler/bin/wrangler.js` is not in the package's exports.
 */
export function resolveWranglerBin(projectRoot: string): string | null {
  let dir = resolve(projectRoot);
  for (;;) {
    const pkgPath = join(dir, 'node_modules', 'wrangler', 'package.json');
    if (existsSync(pkgPath)) {
      const pkg: { bin?: { wrangler?: unknown } } = JSON.parse(readFileSync(pkgPath, 'utf-8'));
      const bin = pkg.bin?.wrangler;
      return typeof bin === 'string' ? join(dirname(pkgPath), bin) : null;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export interface WranglerDevOptions {
  projectRoot: string;
  port: number;
  host: string;
  verbose?: boolean;
}

export interface WranglerDevDeps {
  resolveWrangler(projectRoot: string): string | null;
  spawn(
    command: string,
    args: string[],
    options: { cwd: string; stdio?: 'inherit' },
  ): SupervisedChild;
  createCodegenLoop(options: { projectRoot: string; verbose?: boolean }): DevLoop;
  log: DevLogger;
}

export const wranglerDevDeps: WranglerDevDeps = {
  resolveWrangler: resolveWranglerBin,
  spawn: (command, args, options) => spawn(command, args, options),
  createCodegenLoop: createCodegenOnlyLoop,
  log: consoleLogger,
};

export interface WranglerSession {
  /**
   * Resolves with wrangler's exit code (1 when it died from a signal) once wrangler exited
   * on its own and the codegen watcher stopped. Never resolves after `stop()`.
   */
  exited: Promise<number>;
  /** Stops wrangler and the codegen watcher (Ctrl-C). */
  stop(): Promise<void>;
}

export async function startWranglerDev(
  options: WranglerDevOptions,
  deps: WranglerDevDeps = wranglerDevDeps,
): Promise<Result<WranglerSession, Error>> {
  const { projectRoot, port, host, verbose } = options;

  const bin = deps.resolveWrangler(projectRoot);
  if (!bin) {
    return err(
      new Error(
        `Found a wrangler config but wrangler is not installed in ${projectRoot}.\n` +
          'Install it with: npm i -D wrangler',
      ),
    );
  }

  const child = deps.spawn(process.execPath, [bin, 'dev', '--port', String(port), '--ip', host], {
    cwd: projectRoot,
    stdio: 'inherit',
  });
  const wrangler = superviseChild(child, WRANGLER_STOP_TIMEOUT_MS);
  const codegen = deps.createCodegenLoop({ projectRoot, verbose });

  let stopping = false;
  const exited = wrangler.exited.then(async (code) => {
    if (stopping) return new Promise<number>(() => {});
    const how = code === null ? 'was killed by a signal' : `exited unexpectedly (code ${code})`;
    deps.log.error(`wrangler dev ${how}. Stopping vertz dev; run it again to restart.`);
    await codegen.stop();
    return code ?? 1;
  });

  await codegen.start();

  return ok({
    exited,
    async stop() {
      stopping = true;
      await wrangler.stop();
      await codegen.stop();
    },
  });
}
