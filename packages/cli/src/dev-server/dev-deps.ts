/**
 * Real dependencies of the `vertz dev` loop (see `dev-loop.ts`): the file watcher, the
 * esbuild bundler, the forked server process and the codegen pipeline.
 *
 * The Node primitives (`fs.watch`, `fork`, esbuild, the orchestrator factory) are passed
 * in as a `DevSystem` so the wiring is unit-tested without real watchers or processes.
 */

import { type ForkOptions, fork } from 'node:child_process';
import { readFileSync, watch } from 'node:fs';
import { basename, join } from 'node:path';
import { parseEnv } from 'node:util';
import * as esbuild from 'esbuild';
import { type DbSyncContext, loadDbSyncContext } from '../commands/load-db-context';
import {
  type PipelineConfig,
  PipelineOrchestrator,
  type PipelineResult,
  type PipelineStage,
} from '../pipeline';
import {
  type BuildResult,
  type CodegenRunner,
  createDevLoop,
  type DevLogger,
  type DevLoop,
  type ServerBuilder,
  type ServerProcess,
} from './dev-loop';
import { createDbSyncer } from './db-sync';

// --- Watcher -------------------------------------------------------------------

export interface ClosableWatcher {
  close(): void;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export type FsWatchFn = (
  path: string,
  options: { recursive?: boolean },
  listener: (event: string, filename: string | null) => void,
) => ClosableWatcher;

/** Root files whose changes restart the server (they change config, env or dependencies). */
const ROOT_FILES = /^(?:vertz\.config\.[cm]?[jt]s|tsconfig\.json|package\.json|\.env(?:\..+)?)$/;

/** Editor swap/backup files and other dotfiles under src/. */
function isScratchFile(path: string): boolean {
  const name = basename(path);
  return (
    name.startsWith('.') || name.endsWith('~') || /\.(?:swp|swx|tmp)$/.test(name) || name === '4913'
  );
}

/**
 * Watch `src/` (every file, not only `*.entity.ts`: columns live in `src/schema.ts`) and
 * the config, env and package files at the root. Reports paths relative to the root.
 */
export function watchProject(
  projectRoot: string,
  onChange: (file: string) => void,
  fsWatch: FsWatchFn = watch,
): () => void {
  const src = fsWatch(join(projectRoot, 'src'), { recursive: true }, (_event, filename) => {
    if (!filename || isScratchFile(filename)) return;
    onChange(`src/${filename.replaceAll('\\', '/')}`);
  });
  const root = fsWatch(projectRoot, {}, (_event, filename) => {
    if (filename && ROOT_FILES.test(filename)) onChange(filename);
  });
  // An unhandled 'error' event (EMFILE, a deleted directory) would crash the CLI. The next
  // change event, or a restart of `vertz dev`, recovers.
  const ignore = () => {};
  src.on('error', ignore);
  root.on('error', ignore);
  return () => {
    src.close();
    root.close();
  };
}

// --- Bundler -------------------------------------------------------------------

/** The part of the esbuild API the dev bundler uses. */
export interface EsbuildApi {
  context(
    options: esbuild.BuildOptions,
  ): Promise<{ rebuild(): Promise<unknown>; dispose(): Promise<void> }>;
  formatMessages: typeof esbuild.formatMessages;
}

function isBuildFailure(error: unknown): error is { errors: esbuild.Message[] } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'errors' in error &&
    Array.isArray(error.errors) &&
    error.errors.length > 0
  );
}

/**
 * Bundle the server entry with an incremental esbuild context. Packages stay external
 * (Node resolves them from the project's node_modules); relative imports, TypeScript-only
 * syntax and tsconfig paths are handled by esbuild, like `vertz build`.
 */
export async function createEsbuildBuilder(
  options: { projectRoot: string; entry: string; outfile: string },
  api: EsbuildApi = esbuild,
): Promise<ServerBuilder> {
  const ctx = await api.context({
    absWorkingDir: options.projectRoot,
    entryPoints: [options.entry],
    outfile: options.outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    sourcemap: 'linked',
    target: 'node22',
    logLevel: 'silent',
  });

  return {
    async rebuild(): Promise<BuildResult> {
      try {
        await ctx.rebuild();
        return { ok: true };
      } catch (error) {
        if (isBuildFailure(error)) {
          const formatted = await api.formatMessages(error.errors, {
            kind: 'error',
            color: process.stderr.isTTY === true,
          });
          return { ok: false, message: formatted.join('').trimEnd() };
        }
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    },
    dispose: () => ctx.dispose(),
  };
}

// --- Environment ---------------------------------------------------------------

/**
 * Files read in order; later files override earlier ones, and the shell environment
 * overrides them all. Local (uncommitted) files override the shared ones.
 */
const ENV_FILES = ['.env', '.env.development', '.env.local', '.env.development.local'];

/** Read the project's .env files for the dev server. Missing files are skipped. */
export function loadDevEnv(projectRoot: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const file of ENV_FILES) {
    let content: string;
    try {
      content = readFileSync(join(projectRoot, file), 'utf-8');
    } catch {
      continue;
    }
    for (const [key, value] of Object.entries(parseEnv(content))) {
      if (value !== undefined) env[key] = value;
    }
  }
  return env;
}

// --- Server process ------------------------------------------------------------

/** A child process as far as `superviseChild` needs it. */
export interface SupervisedChild {
  on(event: 'exit', listener: (code: number | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
}

export interface ForkedChild extends SupervisedChild {
  on(event: 'message', listener: (message: unknown) => void): unknown;
  on(event: 'exit', listener: (code: number | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export interface ChildHandle {
  /** Resolves with the exit code (`null` when killed by a signal or failed to start). */
  exited: Promise<number | null>;
  /** SIGTERM, then SIGKILL after `stopTimeoutMs`. Resolves once the child exited. */
  stop(): Promise<void>;
}

export function superviseChild(child: SupervisedChild, stopTimeoutMs: number): ChildHandle {
  let hasExited = false;
  let resolveExited!: (code: number | null) => void;
  const exited = new Promise<number | null>((resolve) => {
    resolveExited = resolve;
  });
  const onGone = (code: number | null) => {
    hasExited = true;
    resolveExited(code);
  };
  child.on('exit', (code: number | null) => onGone(code));
  child.on('error', () => onGone(null));

  return {
    exited,
    async stop() {
      if (hasExited) return;
      const killTimer = setTimeout(() => child.kill('SIGKILL'), stopTimeoutMs);
      child.kill('SIGTERM');
      await exited;
      clearTimeout(killTimer);
    },
  };
}

export type ForkFn = (modulePath: string, args: string[], options: ForkOptions) => ForkedChild;

const nodeFork: ForkFn = (modulePath, args, options) => fork(modulePath, args, options);

export interface ForkDevServerOptions {
  /** Path to `dist/dev-child.js`. */
  childScript: string;
  projectRoot: string;
  /** The bundled server entry the child imports. */
  entry: string;
  host: string;
  /** The parent environment. Defaults to `process.env`. */
  baseEnv?: Record<string, string | undefined>;
  /** How long to wait after SIGTERM before SIGKILL. Default: 2000ms. */
  stopTimeoutMs?: number;
  /** `--inspect[=address]` for the child, from `vertz dev --inspect`. */
  inspectFlag?: string;
}

function isReadyMessage(message: unknown): message is { type: 'ready'; port: number } {
  return (
    typeof message === 'object' &&
    message !== null &&
    'type' in message &&
    message.type === 'ready' &&
    'port' in message &&
    typeof message.port === 'number'
  );
}

/**
 * Fork the server process (`dev-child.js`) for one server generation. The child gets the
 * project's .env values, overridden by the shell environment.
 */
export function forkDevServer(
  options: ForkDevServerOptions,
  port: number,
  forkFn: ForkFn = nodeFork,
): ServerProcess {
  const { childScript, projectRoot, entry, host, stopTimeoutMs = 2000, inspectFlag } = options;
  const baseEnv = options.baseEnv ?? process.env;

  const child = forkFn(childScript, [], {
    cwd: projectRoot,
    // Each restart forks a new child, which opens the inspector on the same address once
    // the previous child has exited (the loop stops it before it forks the next one).
    execArgv: inspectFlag ? ['--enable-source-maps', inspectFlag] : ['--enable-source-maps'],
    env: {
      NODE_ENV: 'development',
      ...loadDevEnv(projectRoot),
      ...baseEnv,
      VERTZ_DEV_ENTRY: entry,
      VERTZ_DEV_PORT: String(port),
      VERTZ_DEV_HOST: host,
    },
  });

  const handle = superviseChild(child, stopTimeoutMs);
  let resolveReady!: (port: number | null) => void;
  const ready = new Promise<number | null>((resolve) => {
    resolveReady = resolve;
  });
  child.on('message', (message: unknown) => {
    if (isReadyMessage(message)) resolveReady(message.port);
  });
  void handle.exited.then(() => resolveReady(null));

  return { ready, exited: handle.exited, stop: handle.stop };
}

// --- Codegen -------------------------------------------------------------------

export interface CodegenOrchestrator {
  runFull(): Promise<PipelineResult>;
  runStages(stages: PipelineStage[]): Promise<PipelineResult>;
  dispose(): Promise<void>;
}

/**
 * Codegen for the dev loop. After a change the orchestrator's compiler is dropped first:
 * its ts-morph project caches source files, so a reused compiler analyzes the old sources.
 */
export function createCodegenRunner(orchestrator: CodegenOrchestrator): CodegenRunner {
  return {
    runFull: () => orchestrator.runFull(),
    async runChanged() {
      await orchestrator.dispose();
      return orchestrator.runStages(['analyze', 'codegen', 'openapi']);
    },
    dispose: () => orchestrator.dispose(),
  };
}

/** Dev codegen config. The database schema is synced by the loop, not by the pipeline. */
export const DEV_PIPELINE_CONFIG: PipelineConfig = {
  sourceDir: 'src',
  outputDir: '.vertz/generated',
  typecheck: false,
  open: false,
  port: 0,
  host: 'localhost',
};

// --- Wiring --------------------------------------------------------------------

export const consoleLogger: DevLogger = {
  info: (message) => console.log(`[vertz] ${message}`),
  error: (message) => console.error(`[vertz] ${message}`),
};

export interface DevSystem {
  fsWatch: FsWatchFn;
  fork: ForkFn;
  esbuild: EsbuildApi;
  createOrchestrator(config: PipelineConfig): CodegenOrchestrator;
  /** The `db` config and schema for the schema sync; `null` without a `db` config. */
  loadDbSyncContext(projectRoot: string): Promise<DbSyncContext | null>;
}

export const nodeSystem: DevSystem = {
  fsWatch: watch,
  fork: nodeFork,
  esbuild,
  createOrchestrator: (config) => new PipelineOrchestrator(config),
  loadDbSyncContext,
};

export interface NodeDevLoopOptions {
  projectRoot: string;
  /** The app's server entry (`src/server.ts`). */
  entry: string;
  port: number;
  host: string;
  /** Path to `dist/dev-child.js`. */
  childScript: string;
  /** `--inspect[=address]` for each server process. */
  inspectFlag?: string;
  verbose?: boolean;
}

/**
 * The codegen half of the loop, for when something else serves the app (`wrangler dev`
 * bundles and reloads the Worker itself).
 */
export function createCodegenOnlyLoop(
  options: { projectRoot: string; verbose?: boolean },
  system: DevSystem = nodeSystem,
): DevLoop {
  return createDevLoop(
    { port: 0, host: 'localhost', verbose: options.verbose },
    {
      watch: (onChange) => watchProject(options.projectRoot, onChange, system.fsWatch),
      codegen: createCodegenRunner(system.createOrchestrator(DEV_PIPELINE_CONFIG)),
      log: consoleLogger,
    },
  );
}

/**
 * The `vertz dev` loop for Node: watch, codegen, bundle, sync the database schema and a
 * forked server process.
 */
export async function createNodeDevLoop(
  options: NodeDevLoopOptions,
  system: DevSystem = nodeSystem,
): Promise<DevLoop> {
  const { projectRoot, entry, port, host, childScript, inspectFlag, verbose } = options;
  // .mjs: the bundle is ESM, and a project without "type": "module" must not depend on
  // Node's module syntax detection to load it.
  const outfile = join(projectRoot, '.vertz', 'dev', 'server.mjs');
  const builder = await createEsbuildBuilder({ projectRoot, entry, outfile }, system.esbuild);

  return createDevLoop(
    { port, host, verbose },
    {
      watch: (onChange) => watchProject(projectRoot, onChange, system.fsWatch),
      codegen: createCodegenRunner(system.createOrchestrator(DEV_PIPELINE_CONFIG)),
      server: {
        builder,
        spawn: (serverPort) =>
          forkDevServer(
            { childScript, projectRoot, entry: outfile, host, inspectFlag },
            serverPort,
            system.fork,
          ),
        syncDatabase: createDbSyncer({
          load: () => system.loadDbSyncContext(projectRoot),
          log: consoleLogger,
        }),
      },
      log: consoleLogger,
    },
  );
}
