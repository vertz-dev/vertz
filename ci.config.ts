import { pipe } from '@vertz/ci';

// Packages with build + typecheck + test scripts that participate in CI.
// Excludes: examples, docs-only sites, runtime platform binaries,
// build-only packages (@vertz/runtime).
const CI_PACKAGES = [
  '@vertz/agents',
  '@vertz/ci',
  '@vertz/cli',
  '@vertz/cloudflare',
  '@vertz/codegen',
  '@vertz/compiler',
  '@vertz/core',
  '@vertz/create-vertz-app',
  '@vertz/db',
  '@vertz/desktop',
  '@vertz/docs',
  '@vertz/errors',
  '@vertz/fetch',
  '@vertz/icons',
  '@vertz/mdx',
  '@vertz/openapi',
  '@vertz/schema',
  '@vertz/server',
  '@vertz/sqlite',
  '@vertz/test',
  '@vertz/testing',
  '@vertz/theme-shadcn',
  '@vertz/tui',
  '@vertz/ui',
  '@vertz/ui-auth',
  '@vertz/ui-canvas',
  '@vertz/ui-primitives',
  '@vertz/ui-server',
  'vertz',
  // sites/landing — the vertz.dev Astro site (fast, no secrets; built so it can't rot)
  '@vertz/landing-astro',
];

// Packages excluded from tests (but still build + typecheck)
const TEST_EXCLUDED = ['@vertz/ui-primitives'];

// Packages that only run tests: they have no build script (create-vertz ships its bin
// as plain JS; integration-tests is private and test-only).
const TEST_ONLY_PACKAGES = ['create-vertz', '@vertz/integration-tests'];

// Packages that only typecheck (no build script): integration-tests' .test-d.ts files only
// run under typecheck.
const TYPECHECK_ONLY_PACKAGES = ['@vertz/integration-tests'];

const TEST_PACKAGES = [
  ...CI_PACKAGES.filter((p) => !TEST_EXCLUDED.includes(p)),
  ...TEST_ONLY_PACKAGES,
];

export default pipe({
  tasks: {
    build: {
      // --if-present: TEST_ONLY_PACKAGES / TYPECHECK_ONLY_PACKAGES have no build script.
      // scripts/__tests__/ci-coverage-packages.test.ts guards every other package has one.
      command: 'bun run --if-present build',
      deps: ['^build'],
      cache: {
        inputs: ['src/**', 'package.json', 'tsconfig.json', 'build.config.ts'],
        outputs: ['dist/**'],
      },
    },

    typecheck: {
      command: 'bun run typecheck',
      deps: ['^build'],
      cache: {
        inputs: ['src/**', 'package.json', 'tsconfig.json', 'tsconfig.typecheck.json'],
        outputs: [],
      },
    },

    test: {
      command: 'bun run test',
      deps: ['^build'],
      env: { DATABASE_TEST_URL: process.env.DATABASE_TEST_URL ?? '' },
      timeout: 120_000,
      cache: {
        inputs: [
          'src/**',
          'bin/**',
          '__tests__/**',
          'tests/**',
          'package.json',
          'tsconfig.json',
          'bunfig.toml',
        ],
        outputs: [],
      },
    },
  },

  workflows: {
    // Build + typecheck only (no tests); typecheck-only packages skip the build
    'build-typecheck': {
      run: ['build', 'typecheck'],
      filter: [...CI_PACKAGES, ...TYPECHECK_ONLY_PACKAGES],
    },

    // Test only (excludes ui-primitives which hangs; adds test-only packages)
    test: {
      run: ['test'],
      filter: TEST_PACKAGES,
    },
  },

  workspace: {
    packages: ['packages/*', 'sites/landing'],
    native: { root: 'native', members: ['vtz', 'vertz-compiler', 'vertz-compiler-core'] },
  },

  cache: {
    local: '.pipe/cache',
  },
});
