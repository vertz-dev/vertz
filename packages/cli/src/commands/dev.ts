/**
 * Vertz Dev Command
 *
 * Node (default): a CLI-owned loop (`dev-server/dev-loop.ts`) watches the project, reruns
 * codegen on every change, rebuilds the server entry with esbuild and swaps in a fresh
 * `node --enable-source-maps` server process that serves the app's default export through
 * the `@vertz/core` Node adapter (the same path as `vertz start`).
 *
 * Cloudflare (a wrangler config at the root, or `--target cloudflare`): the project's
 * `wrangler dev` serves and reloads the Worker; the CLI runs only the codegen watcher.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { err, ok, type Result } from '@vertz/errors';
import { detectAppType } from '../dev-server/app-detector';
import { createNodeDevLoop, type NodeDevLoopOptions } from '../dev-server/dev-deps';
import type { DevLoop } from '../dev-server/dev-loop';
import {
  startWranglerDev,
  WRANGLER_CONFIGS,
  type WranglerDevOptions,
  type WranglerSession,
} from '../dev-server/wrangler-dev';
import { findProjectRoot } from '../utils/paths';

export interface DevCommandOptions {
  /** Default: the PORT environment variable, else 3000. 0 picks a free port. */
  port?: number;
  /** Default: localhost. */
  host?: string;
  /** `node` or `cloudflare`. Default: cloudflare when a wrangler config exists, else node. */
  target?: string;
  /**
   * Run the Node server process under the inspector: `true` for Node's default address
   * (127.0.0.1:9229), or a `[host:]port` string.
   */
  inspect?: boolean | string;
  verbose?: boolean;
}

export type DevTarget = 'node' | 'cloudflare';

/** The `--target` flag if given, else cloudflare when the root has a wrangler config. */
export function resolveDevTarget(
  projectRoot: string,
  flag: string | undefined,
): Result<DevTarget, Error> {
  if (flag !== undefined) {
    if (flag === 'node' || flag === 'cloudflare') return ok(flag);
    return err(new Error(`Unknown --target "${flag}". Use node or cloudflare.`));
  }
  const hasWranglerConfig = WRANGLER_CONFIGS.some((file) => existsSync(join(projectRoot, file)));
  return ok(hasWranglerConfig ? 'cloudflare' : 'node');
}

/** A port, or host:port with a hostname, an IPv4 address or a bracketed IPv6 address. */
const INSPECT_ADDRESS = /^(?:(?:[\w.-]+|\[[\da-f:.]+\]):)?(\d{1,5})$/i;

/** The Node flag for `--inspect[=address]`, or an error for an address Node would reject. */
export function resolveInspectFlag(
  inspect: boolean | string | undefined,
): Result<string | undefined, Error> {
  if (inspect === undefined || inspect === false) return ok(undefined);
  if (inspect === true) return ok('--inspect');
  const port = INSPECT_ADDRESS.exec(inspect)?.[1];
  if (port === undefined || Number(port) > 65535) {
    return err(
      new Error(
        `Invalid --inspect address "${inspect}". Use a port (9230) or host:port (127.0.0.1:9230).`,
      ),
    );
  }
  return ok(`--inspect=${inspect}`);
}

export interface DevActionDeps {
  createNodeDevLoop(options: NodeDevLoopOptions): Promise<DevLoop>;
  startWranglerDev(options: WranglerDevOptions): Promise<Result<WranglerSession, Error>>;
  onShutdown(stop: () => Promise<void>): void;
  exit(code: number): void;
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
  startWranglerDev,
  onShutdown: installShutdownHandlers,
  exit: (code) => process.exit(code),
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

  const target = resolveDevTarget(projectRoot, options.target);
  if (!target.ok) return target;

  const inspectFlag = resolveInspectFlag(options.inspect);
  if (!inspectFlag.ok) return inspectFlag;

  if (target.data === 'cloudflare') {
    if (inspectFlag.data) {
      console.log(
        '[vertz] --inspect only applies to Node. wrangler dev has its own inspector: press d in its output to open DevTools.',
      );
    }
    const session = await deps.startWranglerDev({ projectRoot, port, host, verbose });
    if (!session.ok) return session;
    deps.onShutdown(() => session.data.stop());
    void session.data.exited.then((code) => deps.exit(code));
    return ok(undefined);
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
      inspectFlag: inspectFlag.data,
    });
  } catch (error) {
    return err(error instanceof Error ? error : new Error(String(error)));
  }

  deps.onShutdown(() => loop.stop());
  await loop.start();
  return ok(undefined);
}
