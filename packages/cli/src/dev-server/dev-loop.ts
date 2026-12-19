/**
 * The `vertz dev` loop.
 *
 * Watches the project, reruns codegen on every change and (in Node mode) rebuilds the
 * server entry, syncs the database schema and swaps in a fresh server process. Codegen and the server restart run at
 * the same time. Errors are printed and never end the loop: a failed build keeps the
 * previous server running, a crashed server waits for the next change. A cycle does not
 * wait for the new server to report ready: a server that never boots (a hanging top-level
 * `await`, an unreachable database) is stopped by the next change like any other.
 *
 * Every side effect goes through `DevLoopDeps`, so the loop logic is unit-tested with
 * fakes. The real implementations live in `dev-deps.ts`.
 */

import type { PipelineResult } from '../pipeline';

export interface DevLogger {
  info(message: string): void;
  error(message: string): void;
}

/** Codegen (analyze → codegen → OpenAPI) for the project. */
export interface CodegenRunner {
  /** The first run, at boot. */
  runFull(): Promise<PipelineResult>;
  /** A run after files changed. Must read the changed files from disk. */
  runChanged(): Promise<PipelineResult>;
  dispose(): Promise<void>;
}

export type BuildResult = { ok: true } | { ok: false; message: string };

/** Bundles the server entry to the file the server process imports. */
export interface ServerBuilder {
  rebuild(): Promise<BuildResult>;
  dispose(): Promise<void>;
}

/** A running server process. */
export interface ServerProcess {
  /** Resolves with the port the server listens on, or `null` if it exited first. */
  ready: Promise<number | null>;
  /** Resolves with the exit code once the process has exited. */
  exited: Promise<number | null>;
  /** Stops the process and resolves once it has exited. */
  stop(): Promise<void>;
}

export interface DevServerDeps {
  builder: ServerBuilder;
  spawn(port: number): ServerProcess;
  /**
   * Brings the database schema up to date. Runs after each successful build, before the
   * old server stops, so the new server starts on the synced schema and its own migrations
   * (`autoApply`) find nothing left to do. The old server still serves while the sync runs;
   * the sync only adds tables, columns, indexes and enum values.
   */
  syncDatabase?(): Promise<void>;
}

export interface DevLoopDeps {
  /** Starts watching the project. Returns a function that stops watching. */
  watch(onChange: (file: string) => void): () => void;
  codegen: CodegenRunner;
  /** Omitted when something else (wrangler) serves the app: the loop then only runs codegen. */
  server?: DevServerDeps;
  log: DevLogger;
}

export interface DevLoopOptions {
  port: number;
  host: string;
  /** Quiet period after the last change before a cycle starts. Default: 30ms. */
  debounceMs?: number;
  verbose?: boolean;
}

export interface DevLoop {
  /**
   * Starts watching and runs the first cycle. Resolves with the port once a server reports
   * ready, or with `null` if it exits first or the loop stops.
   */
  start(): Promise<{ port: number | null }>;
  /** Stops watching, waits for the cycle in flight, stops the server and disposes everything. */
  stop(): Promise<void>;
  /** Resolves once no cycle is running or waiting for its debounce, and the server booted. */
  idle(): Promise<void>;
}

const DEFAULT_DEBOUNCE_MS = 30;

type CycleKind = 'initial' | 'change';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createDevLoop(options: DevLoopOptions, deps: DevLoopDeps): DevLoop {
  const { host, verbose = false, debounceMs = DEFAULT_DEBOUNCE_MS } = options;
  const { codegen, server, log } = deps;
  const displayHost = host === '0.0.0.0' ? 'localhost' : host;

  let port = options.port;
  let listeningPort: number | null = null;
  let current: ServerProcess | undefined;
  let announced = false;
  let unwatch: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pendingFiles = new Set<string>();
  let running: Promise<void> | undefined;
  let rerun = false;
  let stopping = false;
  let stopped: Promise<void> | undefined;

  async function runCodegen(kind: CycleKind): Promise<void> {
    let result: PipelineResult;
    try {
      result = kind === 'initial' ? await codegen.runFull() : await codegen.runChanged();
    } catch (error) {
      log.error(`Codegen failed: ${errorMessage(error)}`);
      return;
    }
    if (!result.success) {
      const failed = result.stages
        .filter((stage) => !stage.success)
        .map((stage) => `  - ${stage.stage}: ${stage.error?.message ?? stage.output ?? 'failed'}`);
      log.error(`Codegen failed:\n${failed.join('\n')}`);
      return;
    }
    if (verbose) {
      for (const stage of result.stages) {
        log.info(`Codegen: ${stage.stage}: ${stage.output} (${Math.round(stage.durationMs)}ms)`);
      }
    }
  }

  /** Rebuild and replace the server. Calls `spawned` once the new process is forked (or not). */
  async function swapServer(
    serverDeps: DevServerDeps,
    files: string[],
    startedAt: number,
    spawned: () => void,
  ): Promise<void> {
    try {
      await rebuildAndSpawn(serverDeps, files, startedAt, spawned);
    } finally {
      spawned();
    }
  }

  async function rebuildAndSpawn(
    serverDeps: DevServerDeps,
    files: string[],
    startedAt: number,
    spawned: () => void,
  ): Promise<void> {
    const built = await serverDeps.builder.rebuild();
    if (!built.ok) {
      log.error(built.message);
      log.error(
        current
          ? 'Build failed; the previous server is still running.'
          : 'Build failed; waiting for changes…',
      );
      return;
    }
    if (stopping) return;

    if (serverDeps.syncDatabase) {
      try {
        await serverDeps.syncDatabase();
      } catch (error) {
        log.error(`Database schema sync failed: ${errorMessage(error)}`);
      }
      if (stopping) return;
    }

    if (current) {
      const previous = current;
      current = undefined;
      await previous.stop();
    }
    if (stopping) return;

    const child = serverDeps.spawn(port);
    current = child;
    void child.exited.then((code) => {
      if (current !== child || stopping) return;
      current = undefined;
      listeningPort = null;
      log.error(`Server exited (code ${code}); waiting for changes…`);
    });
    // Not awaited: the next change must be able to replace a server that never boots.
    void child.ready.then((readyPort) => {
      if (readyPort === null || current !== child || stopping) return;
      port = readyPort;
      listeningPort = readyPort;
      if (!announced) {
        announced = true;
        log.info(`Vertz dev server running at http://${displayHost}:${readyPort}`);
      } else {
        log.info(
          `Restarted in ${Math.round(performance.now() - startedAt)}ms (${files.join(', ')})`,
        );
      }
    });
    spawned();
  }

  /**
   * Waits until the current server reports ready, following replacements: resolves with the
   * port, or `null` once there is no server (it exited, the build failed, the loop stopped).
   */
  async function serverReady(): Promise<number | null> {
    for (;;) {
      if (stopping) return null;
      const child = current;
      if (!child) {
        // Between stopping the old server and forking the new one: let the cycle finish.
        if (!running) return listeningPort;
        await running;
        continue;
      }
      const readyPort = await child.ready;
      if (stopping) return null;
      if (current === child) return readyPort;
    }
  }

  /**
   * Codegen runs while the new server process boots. It starts only once that process is
   * forked: the analysis is mostly synchronous, so starting it first would hold up the
   * stop/fork steps, which need the event loop.
   */
  async function runCycle(kind: CycleKind, files: string[]): Promise<void> {
    const startedAt = performance.now();
    if (!server) {
      await runCodegen(kind);
      return;
    }
    let spawned!: () => void;
    const codegenStarts = new Promise<void>((resolve) => {
      spawned = resolve;
    });
    await Promise.all([
      swapServer(server, files, startedAt, spawned),
      codegenStarts.then(() => runCodegen(kind)),
    ]);
  }

  function schedule(kind: CycleKind): void {
    running = (async () => {
      let next = kind;
      do {
        rerun = false;
        const files = [...pendingFiles];
        pendingFiles.clear();
        await runCycle(next, files);
        next = 'change';
      } while (rerun && !stopping);
      running = undefined;
    })();
  }

  function flush(): void {
    timer = undefined;
    if (stopping) return;
    if (running) {
      rerun = true;
      return;
    }
    schedule('change');
  }

  function onChange(file: string): void {
    if (stopping) return;
    pendingFiles.add(file);
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(flush, debounceMs);
  }

  async function shutdown(): Promise<void> {
    stopping = true;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    unwatch?.();
    await running;
    // The cycle in flight saw `stopping` and spawned nothing; stop the server it left.
    if (current) {
      const child = current;
      current = undefined;
      await child.stop();
    }
    await server?.builder.dispose();
    await codegen.dispose();
  }

  return {
    async start() {
      unwatch = deps.watch(onChange);
      schedule('initial');
      await running;
      return { port: await serverReady() };
    },
    stop() {
      stopped ??= shutdown();
      return stopped;
    },
    async idle() {
      for (;;) {
        if (running) {
          await running;
        } else if (timer !== undefined) {
          await new Promise((resolve) => setTimeout(resolve, debounceMs));
        } else if (current) {
          await serverReady();
          if (!running && timer === undefined) return;
        } else {
          return;
        }
      }
    },
  };
}
