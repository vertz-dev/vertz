import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const PROJECT_ROOT = resolve(import.meta.dirname, '../..');
const CODECOV_CONFIG_PATH = resolve(PROJECT_ROOT, 'codecov.yml');
const CI_WORKFLOW_PATH = resolve(PROJECT_ROOT, '.github/workflows/ci.yml');
const CI_JOB = 'build-test';

function extractCodecovFlags(codecovConfig: string): string[] {
  const flagsBlock = codecovConfig.split('\nflags:\n')[1];
  if (!flagsBlock) {
    throw new TypeError('Missing flags block in codecov.yml');
  }

  return [...flagsBlock.matchAll(/^  ([a-z0-9-]+):$/gm)].map((match) => match[1]);
}

function missingPackageDirs(packageNames: string[]): string[] {
  return packageNames.filter(
    (packageName) => !existsSync(resolve(PROJECT_ROOT, `packages/${packageName}`)),
  );
}

/**
 * Workspace packages with a `test` script that CI deliberately filters out of its turbo runs.
 * Every entry needs a reason; anything else with tests must run in CI.
 */
const CI_TEST_EXCLUSIONS: Record<string, string> = {};

/**
 * Package directories with a `test` script that pnpm-workspace.yaml leaves out of the
 * workspace, so nothing installs, builds or tests them. Every entry needs a reason.
 */
const OUTSIDE_WORKSPACE: Record<string, string> = {};

/**
 * Packages without a build script. Turbo skips a task a package has no script for, so a
 * package that loses its build script would silently stop building — only the packages
 * listed here may have none.
 */
const BUILDLESS_PACKAGES: Record<string, string> = {
  'create-vertz': 'ships its bin as plain JS (test-only)',
  '@vertz/integration-tests': 'private, test + typecheck only',
};

interface WorkspacePackage {
  dir: string;
  name: string;
  scripts: Record<string, string>;
}

/** Converts a pnpm-workspace.yaml glob (only `*` is used) into a RegExp over relative dirs. */
function globToRegExp(glob: string): RegExp {
  const source = glob
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]*');
  return new RegExp(`^${source}$`);
}

function packageDirsUnder(root: string): string[] {
  const rootDir = resolve(PROJECT_ROOT, root);
  if (!existsSync(rootDir)) return [];
  return readdirSync(rootDir)
    .map((dir) => `${root}/${dir}`)
    .filter((dir) => existsSync(resolve(PROJECT_ROOT, dir, 'package.json')));
}

function workspaceGlobs(): { include: RegExp[]; exclude: RegExp[]; roots: string[] } {
  const config = parse(readFileSync(resolve(PROJECT_ROOT, 'pnpm-workspace.yaml'), 'utf8')) as {
    packages?: string[];
  };
  const globs = config.packages ?? [];
  const positive = globs.filter((glob) => !glob.startsWith('!'));
  return {
    include: positive.map(globToRegExp),
    exclude: globs
      .filter((glob) => glob.startsWith('!'))
      .map((glob) => globToRegExp(glob.slice(1))),
    roots: [...new Set(positive.map((glob) => glob.split('/')[0]))],
  };
}

function readPackage(dir: string): WorkspacePackage {
  const pkg = JSON.parse(readFileSync(resolve(PROJECT_ROOT, dir, 'package.json'), 'utf8')) as {
    name: string;
    scripts?: Record<string, string>;
  };
  return { dir, name: pkg.name, scripts: pkg.scripts ?? {} };
}

/** Every package directory under a workspace root, whether pnpm includes it or not. */
function candidatePackages(): WorkspacePackage[] {
  return workspaceGlobs().roots.flatMap(packageDirsUnder).map(readPackage);
}

function isInWorkspace(dir: string): boolean {
  const { include, exclude } = workspaceGlobs();
  return include.some((re) => re.test(dir)) && !exclude.some((re) => re.test(dir));
}

function workspacePackages(): WorkspacePackage[] {
  return candidatePackages().filter((pkg) => isInWorkspace(pkg.dir));
}

function scriptsOf(name: string): Record<string, string> {
  const pkg = workspacePackages().find((p) => p.name === name);
  if (!pkg) throw new TypeError(`unknown workspace package ${name}`);
  return pkg.scripts;
}

interface TurboRun {
  tasks: string[];
  excluded: string[];
}

/** The `pnpm turbo run …` commands of the CI build-test job. */
function ciTurboRuns(): TurboRun[] {
  const workflow = parse(readFileSync(CI_WORKFLOW_PATH, 'utf8')) as {
    jobs: Record<string, { steps: { run?: string }[] }>;
  };
  const steps = workflow.jobs[CI_JOB]?.steps ?? [];
  const commands = steps
    .flatMap((step) => (step.run ?? '').split('\n'))
    .map((line) => line.trim())
    .filter((line) => line.startsWith('pnpm turbo run '));

  return commands.map((command) => {
    const args = command.slice('pnpm turbo run '.length).split(/\s+/);
    const tasks = args.filter((arg) => !arg.startsWith('-'));
    const filters = args
      .filter((arg) => arg.startsWith('--filter='))
      .map((arg) => arg.slice('--filter='.length).replace(/^'(.*)'$/, '$1'));
    const included = filters.filter((filter) => !filter.startsWith('!'));
    if (included.length > 0) {
      throw new TypeError(`CI must run turbo on the whole workspace; got --filter=${included[0]}`);
    }
    // `--concurrency 2` puts a bare value after a flag; it is not a task.
    return {
      tasks: tasks.filter((task) => !/^\d+$/.test(task)),
      excluded: filters.map((filter) => filter.slice(1)),
    };
  });
}

/** Workspace packages for which CI runs `task` (turbo skips packages without the script). */
function ciPackagesFor(task: string): string[] {
  const runs = ciTurboRuns().filter((run) => run.tasks.includes(task));
  return workspacePackages()
    .filter((pkg) => task in pkg.scripts)
    .filter((pkg) => runs.some((run) => !run.excluded.includes(pkg.name)))
    .map((pkg) => pkg.name);
}

function turboConfig(): {
  globalDependencies?: string[];
  tasks?: Record<string, { dependsOn?: string[]; env?: string[]; inputs?: string[] }>;
} {
  return JSON.parse(readFileSync(resolve(PROJECT_ROOT, 'turbo.json'), 'utf8'));
}

function turboTask(task: string): { dependsOn?: string[]; env?: string[]; inputs?: string[] } {
  return turboConfig().tasks?.[task] ?? {};
}

/** Env vars that test files gate on with `describe.skipIf(!process.env.X)`. */
function envGatesInTests(): string[] {
  const out = execFileSync(
    'git',
    ['grep', '-hoE', 'skipIf\\(!process\\.env\\.[A-Z0-9_]+', '--', 'packages', 'examples'],
    { cwd: PROJECT_ROOT, encoding: 'utf8' },
  );
  return [
    ...new Set(
      out
        .split('\n')
        .filter(Boolean)
        .map((m) => m.split('.').at(-1) ?? ''),
    ),
  ];
}

describe('Feature: CI covers every package', () => {
  describe('Given the CI build-test job', () => {
    it('then it runs build, typecheck and test through turbo', () => {
      const tasks = new Set(ciTurboRuns().flatMap((run) => run.tasks));

      expect([...tasks].sort()).toEqual(['build', 'test', 'typecheck']);
    });

    it('then it runs the tests of every package that has a test script, unless excluded with a reason', () => {
      const tested = new Set(ciPackagesFor('test'));
      const untested = workspacePackages()
        .filter((pkg) => 'test' in pkg.scripts)
        .map((pkg) => pkg.name)
        .filter((name) => !tested.has(name) && !(name in CI_TEST_EXCLUSIONS));

      expect(untested).toEqual([]);
    });

    it('then it typechecks @vertz/integration-tests (its .test-d.ts files only run under typecheck)', () => {
      expect(ciPackagesFor('typecheck')).toContain('@vertz/integration-tests');
    });
  });

  describe('Given the pnpm workspace', () => {
    it('then every package with a test script is in it, unless left out with a reason', () => {
      const outside = candidatePackages()
        .filter((pkg) => 'test' in pkg.scripts && !isInWorkspace(pkg.dir))
        .map((pkg) => pkg.dir)
        .filter((dir) => !(dir in OUTSIDE_WORKSPACE));

      expect(outside).toEqual([]);
    });

    it('then it really leaves out the packages listed as outside the workspace', () => {
      const included = Object.keys(OUTSIDE_WORKSPACE).filter((dir) => isInWorkspace(dir));

      expect(included).toEqual([]);
    });

    it('then every package CI builds has a typecheck script', () => {
      const missing = ciPackagesFor('build').filter((name) => !('typecheck' in scriptsOf(name)));

      expect(missing).toEqual([]);
    });

    it('then every package CI typechecks or tests has a build script, unless listed as build-less with a reason', () => {
      const ciPackages = new Set([...ciPackagesFor('typecheck'), ...ciPackagesFor('test')]);
      const missing = [...ciPackages].filter(
        (name) => !('build' in scriptsOf(name)) && !(name in BUILDLESS_PACKAGES),
      );

      expect(missing).toEqual([]);
    });

    it('then the build-less list only names packages that really have no build script', () => {
      const withBuild = Object.keys(BUILDLESS_PACKAGES).filter(
        (name) => 'build' in scriptsOf(name),
      );

      expect(withBuild).toEqual([]);
    });
  });

  describe('Given turbo.json', () => {
    it('then typecheck and test wait for the dependencies to build', () => {
      expect(turboTask('typecheck').dependsOn).toContain('^build');
      expect(turboTask('test').dependsOn).toContain('^build');
    });

    it('then the test cache is invalidated when a bin/ file changes', () => {
      expect(turboTask('test').inputs).toContain('bin/**');
    });

    // Every package tsconfig extends the root one, and integration-tests reads lefthook.yml:
    // a change to either must miss the cache.
    it('then the root tsconfig.json and lefthook.yml are global dependencies', () => {
      expect(turboConfig().globalDependencies).toEqual(
        expect.arrayContaining(['tsconfig.json', 'lefthook.yml']),
      );
    });

    it('then the build cache is invalidated when a bin/ file changes', () => {
      expect(turboTask('build').inputs).toContain('bin/**');
    });

    it('then the test cache covers vertz.config.ts and SQL migrations', () => {
      expect(turboTask('test').inputs).toEqual(
        expect.arrayContaining(['vertz.config.ts', 'migrations/**']),
      );
    });

    // Strict env mode hides undeclared variables from tasks, so a gated test would never
    // run through turbo; declaring them in `env` also re-runs it once the variable is set.
    it('then every env var a test is gated on reaches the test task', () => {
      const gates = envGatesInTests();

      expect(gates).toEqual(
        expect.arrayContaining(['MINIMAX_API_KEY', 'CLOUDFLARE_ACCOUNT_ID', 'VERTZ_CLOUD_TOKEN']),
      );
      expect(turboTask('test').env).toEqual(expect.arrayContaining(gates));
    });

    it('then the test task declares no env var that nothing reads', () => {
      expect(turboTask('test').env ?? []).not.toContain('DATABASE_TEST_URL');
    });
  });

  describe('Given codecov.yml', () => {
    it('then it only declares flags for package directories that exist', () => {
      const codecovConfig = readFileSync(CODECOV_CONFIG_PATH, 'utf8');
      const codecovFlags = extractCodecovFlags(codecovConfig);

      expect(codecovFlags.length).toBeGreaterThan(0);
      expect(missingPackageDirs(codecovFlags)).toEqual([]);
    });
  });
});
