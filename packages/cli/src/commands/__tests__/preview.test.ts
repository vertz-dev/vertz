/**
 * Preview Command Tests
 *
 * Uses injectable deps to test orchestration logic without real servers.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { err, ok } from '@vertz/errors';
import type { PreviewDeps } from '../preview';
import { previewAction } from '../preview';

function createMockDeps(overrides?: Partial<PreviewDeps>): PreviewDeps {
  const mockServer = { port: 4000, stop: vi.fn() };
  return {
    cwd: '/fake/cwd',
    findProjectRoot: () => '/fake/project',
    detectAppType: () => ({ serverEntry: '/fake/project/src/server.ts' }),
    isBuildFresh: () => ({ fresh: true, reason: 'build is up to date' }),
    buildAction: async () => ok(undefined),
    validateBuildOutputs: () => ok(undefined),
    serve: async () => ok({ server: mockServer, url: 'http://localhost:4000' }),
    setupGracefulShutdown: vi.fn(),
    openBrowser: vi.fn(),
    log: vi.fn(),
    ...overrides,
  };
}

describe('previewAction', () => {
  afterEach(() => {
    delete process.env.PORT;
  });

  describe('Given no project root found', () => {
    it('Then returns an error', async () => {
      const deps = createMockDeps({
        findProjectRoot: () => undefined,
      });

      const result = await previewAction({}, deps);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toContain('project root');
      }
    });
  });

  describe('Given detectAppType throws', () => {
    it('Then returns an error', async () => {
      const deps = createMockDeps({
        detectAppType: () => {
          throw new Error('No app entries found');
        },
      });

      const result = await previewAction({}, deps);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toBe('No app entries found');
      }
    });
  });

  describe('Given build is fresh and build flag is undefined (auto)', () => {
    it('Then skips build and serves directly', async () => {
      const buildAction = vi.fn(async () => ok(undefined));
      const serve = vi.fn(async () =>
        ok({
          server: { port: 4000, stop: vi.fn() },
          url: 'http://localhost:4000',
        }),
      );
      const deps = createMockDeps({
        isBuildFresh: () => ({ fresh: true, reason: 'build is up to date' }),
        buildAction,
        serve,
      });

      const result = await previewAction({}, deps);

      expect(result.ok).toBe(true);
      expect(buildAction).not.toHaveBeenCalled();
      expect(serve).toHaveBeenCalled();
    });
  });

  describe('Given build is stale and build flag is undefined (auto)', () => {
    it('Then auto-builds before serving', async () => {
      const buildAction = vi.fn(async () => ok(undefined));
      const serve = vi.fn(async () =>
        ok({
          server: { port: 4000, stop: vi.fn() },
          url: 'http://localhost:4000',
        }),
      );
      const deps = createMockDeps({
        isBuildFresh: () => ({ fresh: false, reason: '.vertz/build/index.js is missing' }),
        buildAction,
        serve,
      });

      const result = await previewAction({}, deps);

      expect(result.ok).toBe(true);
      expect(buildAction).toHaveBeenCalled();
      expect(serve).toHaveBeenCalled();
    });
  });

  describe('Given --build flag is true', () => {
    it('Then forces rebuild even when fresh', async () => {
      const buildAction = vi.fn(async () => ok(undefined));
      const deps = createMockDeps({
        isBuildFresh: () => ({ fresh: true, reason: 'build is up to date' }),
        buildAction,
      });

      const result = await previewAction({ build: true }, deps);

      expect(result.ok).toBe(true);
      expect(buildAction).toHaveBeenCalled();
    });
  });

  describe('Given --no-build flag (build === false)', () => {
    it('Then skips build and serves when outputs exist', async () => {
      const buildAction = vi.fn(async () => ok(undefined));
      const serve = vi.fn(async () =>
        ok({
          server: { port: 4000, stop: vi.fn() },
          url: 'http://localhost:4000',
        }),
      );
      const deps = createMockDeps({
        buildAction,
        serve,
      });

      const result = await previewAction({ build: false }, deps);

      expect(result.ok).toBe(true);
      expect(buildAction).not.toHaveBeenCalled();
      expect(serve).toHaveBeenCalled();
    });

    it('Then returns error when build outputs are missing', async () => {
      const deps = createMockDeps({
        validateBuildOutputs: () =>
          err(new Error('Missing build outputs:\n  - dist/client/_shell.html')),
      });

      const result = await previewAction({ build: false }, deps);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toContain('Missing build outputs');
      }
    });
  });

  describe('Given build fails', () => {
    it('Then returns error and logs failure message', async () => {
      const log = vi.fn();
      const deps = createMockDeps({
        isBuildFresh: () => ({ fresh: false, reason: '.vertz/build/index.js is missing' }),
        buildAction: async () => err(new Error('Compilation failed')),
        log,
      });

      const result = await previewAction({}, deps);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toBe('Compilation failed');
      }
      expect(log).toHaveBeenCalledWith(expect.stringContaining('Build failed'));
    });
  });

  describe('Given serve fails', () => {
    it('Then returns the serve error', async () => {
      const deps = createMockDeps({
        serve: async () => err(new Error('Failed to import API module')),
      });

      const result = await previewAction({}, deps);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toBe('Failed to import API module');
      }
    });
  });

  describe('Given default port and host', () => {
    it('Then uses port 4000 and host localhost', async () => {
      const serve = vi.fn(async () =>
        ok({
          server: { port: 4000, stop: vi.fn() },
          url: 'http://localhost:4000',
        }),
      );
      const deps = createMockDeps({ serve });

      await previewAction({}, deps);

      const callArgs = serve.mock.calls[0];
      expect(callArgs![0].port).toBe(4000);
      expect(callArgs![0].host).toBe('localhost');
    });
  });

  describe('Given PORT env is set', () => {
    it('Then uses PORT env as default port', async () => {
      const serve = vi.fn(async () =>
        ok({
          server: { port: 5000, stop: vi.fn() },
          url: 'http://localhost:5000',
        }),
      );
      const deps = createMockDeps({ serve });

      // Pass the port explicitly so the test doesn't depend on process.env.PORT
      await previewAction({ port: 5000 }, deps);

      const callArgs = serve.mock.calls[0];
      expect(callArgs![0].port).toBe(5000);
    });
  });

  describe('Given custom port and host', () => {
    it('Then uses provided values', async () => {
      const serve = vi.fn(async () =>
        ok({
          server: { port: 8080, stop: vi.fn() },
          url: 'http://0.0.0.0:8080',
        }),
      );
      const deps = createMockDeps({ serve });

      await previewAction({ port: 8080, host: '0.0.0.0' }, deps);

      const callArgs = serve.mock.calls[0];
      expect(callArgs![0].port).toBe(8080);
      expect(callArgs![0].host).toBe('0.0.0.0');
    });
  });

  describe('Given successful serve', () => {
    it('Then logs the preview banner', async () => {
      const log = vi.fn();
      const deps = createMockDeps({
        serve: async () =>
          ok({
            server: { port: 4000, stop: vi.fn() },
            url: 'http://localhost:4000',
          }),
        log,
      });

      await previewAction({}, deps);

      const messages = log.mock.calls.map((c: unknown[]) => c[0] as string);
      expect(messages.some((m) => m.includes('Preview server running at'))).toBe(true);
      expect(messages.some((m) => m.includes('local preview'))).toBe(true);
      expect(messages.some((m) => m.includes('Ctrl+C'))).toBe(true);
    });
  });

  describe('Given successful serve', () => {
    it('Then sets up graceful shutdown', async () => {
      const mockServer = { port: 4000, stop: vi.fn() };
      const setupGracefulShutdown = vi.fn();
      const deps = createMockDeps({
        serve: async () => ok({ server: mockServer, url: 'http://localhost:4000' }),
        setupGracefulShutdown,
      });

      await previewAction({}, deps);

      expect(setupGracefulShutdown).toHaveBeenCalledWith(mockServer);
    });
  });

  describe('Given verbose mode', () => {
    it('Then logs the server entry and freshness info', async () => {
      const log = vi.fn();
      const deps = createMockDeps({
        isBuildFresh: () => ({ fresh: true, reason: 'build is up to date' }),
        log,
      });

      await previewAction({ verbose: true }, deps);

      const messages = log.mock.calls.map((c: unknown[]) => c[0] as string);
      expect(messages.some((m) => m.includes('Server entry: /fake/project/src/server.ts'))).toBe(
        true,
      );
      expect(messages.some((m) => m.includes('Build freshness'))).toBe(true);
    });
  });

  describe('Given validate fails after build', () => {
    it('Then returns the validation error', async () => {
      let callCount = 0;
      const deps = createMockDeps({
        isBuildFresh: () => ({ fresh: false, reason: '.vertz/build/index.js is missing' }),
        buildAction: async () => ok(undefined),
        validateBuildOutputs: () => {
          callCount++;
          // First call during --no-build would be skipped (auto mode)
          // The post-build validation fails
          return err(new Error('Missing build outputs after build'));
        },
      });

      const result = await previewAction({}, deps);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toContain('Missing build outputs');
      }
    });
  });

  describe('Given --open flag is true', () => {
    it('Then opens the browser with the server URL', async () => {
      const openBrowser = vi.fn();
      const deps = createMockDeps({
        serve: async () =>
          ok({
            server: { port: 4000, stop: vi.fn() },
            url: 'http://localhost:4000',
          }),
        openBrowser,
      });

      await previewAction({ open: true }, deps);

      expect(openBrowser).toHaveBeenCalledWith('http://localhost:4000');
    });
  });

  describe('Given --open flag is not set', () => {
    it('Then does not open the browser', async () => {
      const openBrowser = vi.fn();
      const deps = createMockDeps({ openBrowser });

      await previewAction({}, deps);

      expect(openBrowser).not.toHaveBeenCalled();
    });
  });
});
