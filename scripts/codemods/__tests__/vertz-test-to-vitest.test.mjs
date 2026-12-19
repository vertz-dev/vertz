import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { main, transformSource } from '../vertz-test-to-vitest.mjs';

const FILE = 'packages/pkg/src/__tests__/a.test.ts';

function run(source, file = FILE) {
  return transformSource(source, file);
}

describe('import source', () => {
  it('rewrites @vertz/test to vitest keeping the specifier list', () => {
    const out = run(`import { describe, expect, it } from '@vertz/test';\n`);
    assert.equal(out.output, `import { describe, expect, it } from 'vitest';\n`);
  });
});

describe('mock', () => {
  it('rewrites mock(impl) to vi.fn(impl) and imports vi instead of mock', () => {
    const out = run(
      `import { describe, expect, it, mock } from '@vertz/test';\nconst fn = mock(() => 1);\n`,
    );
    assert.equal(
      out.output,
      `import { describe, expect, it, vi } from 'vitest';\nconst fn = vi.fn(() => 1);\n`,
    );
  });
});

describe('spyOn', () => {
  it('rewrites spyOn(obj, key) to vi.spyOn(obj, key)', () => {
    const out = run(
      `import { it, spyOn } from '@vertz/test';\nit('x', () => { spyOn(console, 'log'); });\n`,
    );
    assert.equal(
      out.output,
      `import { it, vi } from 'vitest';\nit('x', () => { vi.spyOn(console, 'log'); });\n`,
    );
  });
});

describe('mock members', () => {
  it('rewrites mock.restore() to vi.restoreAllMocks()', () => {
    const out = run(
      `import { afterEach, mock } from '@vertz/test';\nafterEach(() => mock.restore());\n`,
    );
    assert.equal(
      out.output,
      `import { afterEach, vi } from 'vitest';\nafterEach(() => vi.restoreAllMocks());\n`,
    );
  });

  // vtz's mock.restore() also cleared call history; vi.restoreAllMocks() only restores
  // vi.spyOn spies, so vi.mock()/vi.fn() mocks keep their calls into the next test.
  it('flags mock.restore() and mock.restoreAllMocks() so call-history assertions get checked', () => {
    const src =
      `import { afterEach, mock } from '@vertz/test';\n` +
      `afterEach(() => mock.restore());\n` +
      `afterEach(() => mock.restoreAllMocks());\n`;
    const out = run(src);
    assert.deepEqual(
      out.flags.map((f) => [f.line, f.kind]),
      [
        [2, 'mock-restore'],
        [3, 'mock-restore'],
      ],
    );
    assert.match(out.flags[0].reason, /clearAllMocks/);
  });
});

describe('mock members (more)', () => {
  it('rewrites mock.module(path, factory) to vi.mock(path, factory)', () => {
    const out = run(`import { mock } from '@vertz/test';\nmock.module('./x', () => ({}));\n`);
    assert.equal(out.output, `import { vi } from 'vitest';\nvi.mock('./x', () => ({}));\n`);
  });

  it('flags mock.<member> it cannot map and leaves it alone', () => {
    const src = `import { mock } from '@vertz/test';\n\nmock.unknownThing();\n`;
    const out = run(src);
    assert.equal(out.output, `import { vi } from 'vitest';\n\nmock.unknownThing();\n`);
    assert.deepEqual(
      out.flags.map((f) => [f.line, f.kind]),
      [[3, 'mock-member']],
    );
  });
});

describe('import specifiers', () => {
  it('does not import vi twice when mock and vi are both imported', () => {
    const out = run(`import { mock, vi } from '@vertz/test';\nvi.fn(); mock();\n`);
    assert.equal(out.output, `import { vi } from 'vitest';\nvi.fn(); vi.fn();\n`);
  });

  it('follows an aliased mock import (mock as m)', () => {
    const out = run(`import { mock as m } from '@vertz/test';\nconst a = m(() => 1);\n`);
    assert.equal(out.output, `import { vi } from 'vitest';\nconst a = vi.fn(() => 1);\n`);
  });

  it('uses the local name of an aliased vi import (vi as v)', () => {
    const out = run(`import { mock, vi as v } from '@vertz/test';\nmock();\n`);
    assert.equal(out.output, `import { vi as v } from 'vitest';\nv.fn();\n`);
  });

  it('keeps a multi-line specifier list multi-line', () => {
    const src = [
      `import {`,
      `  afterEach,`,
      `  describe,`,
      `  mock,`,
      `  spyOn,`,
      `} from '@vertz/test';`,
      `mock(); spyOn(a, 'b');`,
      ``,
    ].join('\n');
    const expected = [
      `import {`,
      `  afterEach,`,
      `  describe,`,
      `  vi,`,
      `} from 'vitest';`,
      `vi.fn(); vi.spyOn(a, 'b');`,
      ``,
    ].join('\n');
    assert.equal(run(src).output, expected);
  });
});

describe('scope awareness', () => {
  it('leaves a local parameter named mock alone', () => {
    const src = `import { it } from '@vertz/test';\nfunction f(mock) {\n  return mock.d1;\n}\n`;
    assert.equal(
      run(src).output,
      `import { it } from 'vitest';\nfunction f(mock) {\n  return mock.d1;\n}\n`,
    );
  });

  it('leaves a local const named test alone', () => {
    const src = `import { expect, it } from '@vertz/test';\nit('x', () => {\n  const test = 1;\n  expect(test).toBe(1);\n});\n`;
    assert.equal(run(src).output, src.replace('@vertz/test', 'vitest'));
  });
});

describe('empty imports', () => {
  it('removes an import that only brought in an unused mock', () => {
    const out = run(`import { mock } from '@vertz/test';\nimport { x } from './x';\nx();\n`);
    assert.equal(out.output, `import { x } from './x';\nx();\n`);
  });
});

describe('globals vtz injected', () => {
  it('adds vi to the existing import when vi is used without being imported', () => {
    const out = run(
      `import { describe, it } from '@vertz/test';\nit('x', () => vi\n  .spyOn(process, 'exit'));\n`,
    );
    assert.equal(
      out.output,
      `import { describe, it, vi } from 'vitest';\nit('x', () => vi\n  .spyOn(process, 'exit'));\n`,
    );
  });
});

describe('unrelated files', () => {
  it('leaves a non-test source file that mentions mock/vi globals untouched', () => {
    const src = `export const a = mock();\nexport const b = vi.fn();\n`;
    const out = run(src, 'packages/pkg/src/a.ts');
    assert.equal(out.output, src);
    assert.equal(out.changed, false);
  });
});

describe('globals in files with no test import', () => {
  it('inserts a vitest import above the first import, below the header comment', () => {
    const src = `// header\nimport { join } from 'node:path';\n\nit('x', () => { expect(join('a')).toBe('a'); });\n`;
    assert.equal(
      run(src).output,
      `// header\nimport { expect, it } from 'vitest';\nimport { join } from 'node:path';\n\nit('x', () => { expect(join('a')).toBe('a'); });\n`,
    );
  });

  it('rewrites a global mock() and imports vi for it', () => {
    const src = `it('x', () => { const f = mock(); });\n`;
    assert.equal(
      run(src).output,
      `import { it, vi } from 'vitest';\nit('x', () => { const f = vi.fn(); });\n`,
    );
  });
});

describe('MockFunction', () => {
  it('maps the inline type import and its references to Vitest Mock', () => {
    const src = `import { it, type MockFunction } from '@vertz/test';\nlet spy: MockFunction<(a: string) => void>;\n`;
    assert.equal(
      run(src).output,
      `import { it, type Mock } from 'vitest';\nlet spy: Mock<(a: string) => void>;\n`,
    );
  });

  it('turns MockFunction<TArgs, TReturn> into Mock<(...args: TArgs) => TReturn>', () => {
    const src = `import type { MockFunction } from '@vertz/test';\nlet spy: MockFunction<[string], number>;\n`;
    assert.equal(
      run(src).output,
      `import type { Mock } from 'vitest';\nlet spy: Mock<(...args: [string]) => number>;\n`,
    );
  });
});

describe('MockFunction name conflicts', () => {
  it('ignores the word Mock in comments when choosing the name', () => {
    const src = `import { type MockFunction } from '@vertz/test';\n// Mock the server\nlet s: MockFunction;\n`;
    assert.equal(
      run(src).output,
      `import { type Mock } from 'vitest';\n// Mock the server\nlet s: Mock;\n`,
    );
  });

  it('imports Mock as MockFunction when Mock is already declared', () => {
    const src = `import { type MockFunction } from '@vertz/test';\nclass Mock {}\nlet s: MockFunction;\n`;
    assert.equal(
      run(src).output,
      `import { type Mock as MockFunction } from 'vitest';\nclass Mock {}\nlet s: MockFunction;\n`,
    );
  });
});

describe('matchers', () => {
  it('rewrites expect(x).toBeFunction() to toBeTypeOf("function")', () => {
    const src = `import { expect } from '@vertz/test';\nexpect(x).toBeFunction();\n`;
    assert.equal(
      run(src).output,
      `import { expect } from 'vitest';\nexpect(x).toBeTypeOf('function');\n`,
    );
  });

  it('rewrites through .not/.resolves chains (toBeString)', () => {
    const src = `import { expect } from '@vertz/test';\nexpect(x).not.toBeString();\nawait expect(p).resolves.toBeString();\n`;
    assert.equal(
      run(src).output,
      `import { expect } from 'vitest';\nexpect(x).not.toBeTypeOf('string');\nawait expect(p).resolves.toBeTypeOf('string');\n`,
    );
  });

  it('leaves expectTypeOf(x).toBeFunction() alone (valid in Vitest)', () => {
    const src = `import { expectTypeOf } from '@vertz/test';\nexpectTypeOf(x).toBeFunction();\nexpectTypeOf(x).not.toBeString();\n`;
    assert.equal(run(src).output, src.replace('@vertz/test', 'vitest'));
  });
});

describe('import.meta', () => {
  it('rewrites import.meta.dir to import.meta.dirname', () => {
    const src = `const d = join(import.meta.dir, 'x');\n`;
    assert.equal(run(src).output, `const d = join(import.meta.dirname, 'x');\n`);
  });

  it('leaves import.meta.dir inside strings and template text alone', () => {
    const src = "f('import.meta.dir,');\nconst t = `import.meta.dir ${import.meta.dir}`;\n";
    assert.equal(
      run(src).output,
      "f('import.meta.dir,');\nconst t = `import.meta.dir ${import.meta.dirname}`;\n",
    );
  });

  it('rewrites import.meta.path to import.meta.filename', () => {
    assert.equal(run(`f(import.meta.path);\n`).output, `f(import.meta.filename);\n`);
  });

  it('flags import.meta.file and import.meta.main', () => {
    const out = run(`f(import.meta.file);\nif (import.meta.main) g();\n`);
    assert.equal(out.changed, false);
    assert.deepEqual(
      out.flags.map((f) => [f.line, f.kind]),
      [
        [1, 'import-meta'],
        [2, 'import-meta'],
      ],
    );
  });
});

describe('vi.mock factories', () => {
  it('wraps a module-scope const captured by a vi.mock factory in vi.hoisted', () => {
    const src = [
      `import { mock, vi } from '@vertz/test';`,
      `import { devAction } from '../dev';`,
      ``,
      `const mockFindProjectRoot = mock();`,
      ``,
      `vi.mock('../../utils/paths', () => ({`,
      `  findProjectRoot: mockFindProjectRoot,`,
      `}));`,
      ``,
    ].join('\n');
    const expected = [
      `import { vi } from 'vitest';`,
      `import { devAction } from '../dev';`,
      ``,
      `const mockFindProjectRoot = vi.hoisted(() => vi.fn());`,
      ``,
      `vi.mock('../../utils/paths', () => ({`,
      `  findProjectRoot: mockFindProjectRoot,`,
      `}));`,
      ``,
    ].join('\n');
    const out = run(src);
    assert.equal(out.output, expected);
    assert.deepEqual(out.flags, []);
  });
});

describe('vi.mock factories (edge cases)', () => {
  it('parenthesizes an object-literal initializer inside vi.hoisted', () => {
    const src = `import { vi } from '@vertz/test';\nconst mocks = { a: vi.fn() };\nvi.mock('./a', () => mocks);\n`;
    assert.equal(
      run(src).output,
      `import { vi } from 'vitest';\nconst mocks = vi.hoisted(() => ({ a: vi.fn() }));\nvi.mock('./a', () => mocks);\n`,
    );
  });

  it('flags (and does not wrap) a captured const whose initializer uses an import', () => {
    const src = `import { vi } from '@vertz/test';\nimport { real } from './real';\nconst m = vi.fn(real);\nvi.mock('./a', () => ({ m }));\n`;
    const out = run(src);
    assert.equal(out.output, src.replace('@vertz/test', 'vitest'));
    assert.deepEqual(
      out.flags.map((f) => [f.line, f.kind]),
      [[4, 'vi-mock-factory']],
    );
  });

  it('flags a factory that reads an import directly', () => {
    const src = `import { vi } from '@vertz/test';\nimport { real } from './real';\nvi.mock('./a', () => ({ real }));\n`;
    const out = run(src);
    assert.deepEqual(
      out.flags.map((f) => [f.line, f.kind]),
      [[3, 'vi-mock-factory']],
    );
  });

  it('ignores captures inside functions nested in the factory (they run later)', () => {
    const src = `import { vi } from '@vertz/test';\nconst m = vi.fn();\nvi.mock('./a', () => ({ f: (...a) => m(...a) }));\n`;
    const out = run(src);
    assert.equal(out.output, src.replace('@vertz/test', 'vitest'));
    assert.deepEqual(out.flags, []);
  });

  it('wraps a dependency chain of hoistable consts', () => {
    const src = `import { vi } from '@vertz/test';\nconst a = vi.fn();\nconst b = { a };\nvi.mock('./x', () => b);\n`;
    assert.equal(
      run(src).output,
      `import { vi } from 'vitest';\nconst a = vi.hoisted(() => vi.fn());\nconst b = vi.hoisted(() => ({ a }));\nvi.mock('./x', () => b);\n`,
    );
  });

  it('flags vi.mock called inside a block (Vitest hoists it to the top anyway)', () => {
    const src = `import { describe, vi } from '@vertz/test';\ndescribe('x', () => {\n  vi.mock('./a', () => ({}));\n});\n`;
    const out = run(src);
    assert.deepEqual(
      out.flags.map((f) => [f.line, f.kind]),
      [[3, 'vi-mock-nested']],
    );
  });
});

describe('runtime flags', () => {
  function kinds(src) {
    return run(src).flags.map((f) => [f.line, f.kind]);
  }

  it('flags Bun.* uses but not a local named Bun', () => {
    const src = `import { it } from '@vertz/test';\nconst s = Bun.serve({});\nfunction f(Bun) { return Bun.x; }\n`;
    assert.deepEqual(kinds(src), [[2, 'bun-api']]);
  });

  it("flags globalThis.Bun and 'Bun' in globalThis", () => {
    const src = `import { it } from '@vertz/test';\nconst a = typeof globalThis.Bun;\nconst b = 'Bun' in globalThis;\n`;
    assert.deepEqual(kinds(src), [
      [2, 'bun-api'],
      [3, 'bun-api'],
    ]);
  });

  it('flags __vtz_* globals, property accesses and string keys', () => {
    const src = `import { it } from '@vertz/test';\n__vtz_http.serve();\n(globalThis as any).__vtz_runtime = 1;\nconst c = '__vtz_runtime' in globalThis;\n`;
    assert.deepEqual(kinds(src), [
      [2, 'vtz-api'],
      [3, 'vtz-api'],
      [4, 'vtz-api'],
    ]);
  });

  it('flags skipIf/runIf gated on Bun/vtz detection', () => {
    const src = `import { describe, it } from '@vertz/test';\nconst hasBun = 'x' in globalThis;\ndescribe.skipIf(!hasBun)('a', () => {});\nit.skipIf(hasVtz)('b', () => {});\n`;
    assert.deepEqual(kinds(src), [
      [3, 'runtime-skip'],
      [4, 'runtime-skip'],
    ]);
  });

  it('flags bun:* imports', () => {
    const src = `import { Database } from 'bun:sqlite';\nimport { it } from '@vertz/test';\n`;
    assert.deepEqual(kinds(src), [[1, 'bun-api']]);
  });
});

describe('constructor mocks', () => {
  function kinds(src) {
    return run(src).flags.map((f) => [f.line, f.kind]);
  }

  it('flags spyOn(mod, "Capitalized").mockImplementation(arrow)', () => {
    const src = `import { spyOn } from '@vertz/test';\nspyOn(mod, 'BuildOrchestrator').mockImplementation(() => ({}));\n`;
    assert.deepEqual(kinds(src), [[2, 'constructor-mock']]);
  });

  it('does not flag spyOn(console, "log").mockImplementation(arrow)', () => {
    const src = `import { spyOn } from '@vertz/test';\nspyOn(console, 'log').mockImplementation(() => {});\n`;
    assert.deepEqual(kinds(src), []);
  });

  it('flags arrow implementations of a mock exposed under a Capitalized key', () => {
    const src = [
      `import { mock, vi } from '@vertz/test';`,
      `const mockPO = mock();`,
      `vi.mock('./p', () => ({ PipelineOrchestrator: mockPO }));`,
      `mockPO.mockImplementation(() => ({ run() {} }));`,
      `mockPO.mockImplementation(function () { return {}; });`,
      ``,
    ].join('\n');
    assert.deepEqual(kinds(src), [[4, 'constructor-mock']]);
  });

  it('flags vi.fn(arrow) whose variable is used with new', () => {
    const src = `import { vi } from '@vertz/test';\nconst Client = vi.fn(() => ({}));\nconst c = new Client();\n`;
    assert.deepEqual(kinds(src), [[2, 'constructor-mock']]);
  });
});

describe('constructor mocks (assigned spies)', () => {
  it('follows a let that is later assigned a spy on a Capitalized export', () => {
    const src = [
      `import { spyOn } from '@vertz/test';`,
      `let spy;`,
      `spy = spyOn(mod, 'BuildOrchestrator');`,
      `spy.mockImplementation(() => ({}));`,
      ``,
    ].join('\n');
    assert.deepEqual(
      run(src).flags.map((f) => [f.line, f.kind]),
      [[4, 'constructor-mock']],
    );
  });
});

describe('unsupported import shapes', () => {
  function kinds(src) {
    return run(src).flags.map((f) => [f.line, f.kind]);
  }

  it('flags a namespace import but still points it at vitest', () => {
    const out = run(`import * as t from '@vertz/test';\nt.mock();\n`);
    assert.equal(out.output, `import * as t from 'vitest';\nt.mock();\n`);
    assert.deepEqual(
      out.flags.map((f) => [f.line, f.kind]),
      [[1, 'import']],
    );
  });

  it('flags a named export with no Vitest mapping and keeps it', () => {
    const out = run(`import { it, type MockState } from '@vertz/test';\n`);
    assert.equal(out.output, `import { it, type MockState } from 'vitest';\n`);
    assert.deepEqual(
      out.flags.map((f) => [f.line, f.kind]),
      [[1, 'import']],
    );
  });

  it('flags subpath imports, re-exports and dynamic imports of @vertz/test', () => {
    const src = `import { x } from '@vertz/test/extra';\nexport { it } from '@vertz/test';\nconst m = await import('@vertz/test');\n`;
    assert.deepEqual(kinds(src), [
      [1, 'import'],
      [2, 'import'],
      [3, 'import'],
    ]);
  });
});

describe('misc rewrites', () => {
  it('keeps type arguments on mock<Fn>(impl)', () => {
    const src = `import { mock } from '@vertz/test';\nconst s = mock<() => void>(() => {});\n`;
    assert.equal(
      run(src).output,
      `import { vi } from 'vitest';\nconst s = vi.fn<() => void>(() => {});\n`,
    );
  });

  it('flags jest-extended matchers it cannot rewrite', () => {
    const out = run(`import { expect } from '@vertz/test';\nexpect(s).toStartWith('a');\n`);
    assert.equal(out.changed, true);
    assert.deepEqual(
      out.flags.map((f) => [f.line, f.kind]),
      [[2, 'matcher']],
    );
  });
});

describe('idempotency', () => {
  const FIXTURE = [
    `/**`,
    ` * Header comment mentioning vi.mock() and import.meta.dir.`,
    ` */`,
    `import {`,
    `  afterEach,`,
    `  beforeEach,`,
    `  describe,`,
    `  expect,`,
    `  it,`,
    `  type MockFunction,`,
    `  mock,`,
    `  spyOn,`,
    `} from '@vertz/test';`,
    `import { join } from 'node:path';`,
    `import { run } from '../run';`,
    ``,
    `const mockRoot = mock(() => '/root');`,
    `vi.mock('../paths', () => ({ findRoot: mockRoot }));`,
    ``,
    `describe('run', () => {`,
    `  let logSpy: MockFunction<(...args: unknown[]) => void>;`,
    `  beforeEach(() => {`,
    `    logSpy = spyOn(console, 'log').mockImplementation(() => {});`,
    `  });`,
    `  afterEach(() => mock.restore());`,
    `  it('works', () => {`,
    `    expect(run).toBeFunction();`,
    `    expect(join(import.meta.dir, 'x')).not.toContain('import.meta.dir');`,
    `  });`,
    `});`,
    ``,
  ].join('\n');

  it('produces the expected first-run output', () => {
    const out = run(FIXTURE);
    assert.equal(
      out.output,
      [
        `/**`,
        ` * Header comment mentioning vi.mock() and import.meta.dir.`,
        ` */`,
        `import {`,
        `  afterEach,`,
        `  beforeEach,`,
        `  describe,`,
        `  expect,`,
        `  it,`,
        `  type Mock,`,
        `  vi,`,
        `} from 'vitest';`,
        `import { join } from 'node:path';`,
        `import { run } from '../run';`,
        ``,
        `const mockRoot = vi.hoisted(() => vi.fn(() => '/root'));`,
        `vi.mock('../paths', () => ({ findRoot: mockRoot }));`,
        ``,
        `describe('run', () => {`,
        `  let logSpy: Mock<(...args: unknown[]) => void>;`,
        `  beforeEach(() => {`,
        `    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});`,
        `  });`,
        `  afterEach(() => vi.restoreAllMocks());`,
        `  it('works', () => {`,
        `    expect(run).toBeTypeOf('function');`,
        `    expect(join(import.meta.dirname, 'x')).not.toContain('import.meta.dir');`,
        `  });`,
        `});`,
        ``,
      ].join('\n'),
    );
  });

  it('makes no changes on a second run', () => {
    const once = run(FIXTURE).output;
    const twice = run(once);
    assert.equal(twice.output, once);
    assert.equal(twice.changed, false);
    assert.deepEqual(twice.edits, {});
  });
});

describe('CLI', () => {
  let dir;
  let lines;
  const io = () => ({ cwd: dir, log: (line) => lines.push(line) });
  const write = (rel, text) => {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  };
  const read = (rel) => readFileSync(join(dir, rel), 'utf8');

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'vertz-codemod-'));
    lines = [];
    write(
      'pkg/src/__tests__/a.test.ts',
      `import { mock } from '@vertz/test';\nconst f = mock();\nBun.file('x');\n`,
    );
    write('pkg/src/b.ts', `export const b = 1;\n`);
    write('pkg/node_modules/dep/c.test.ts', `import { it } from '@vertz/test';\n`);
    write('pkg/dist/d.test.ts', `import { it } from '@vertz/test';\n`);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('--dry-run reports changes and flags without writing', () => {
    const code = main(['pkg', '--dry-run'], io());
    assert.equal(code, 0);
    assert.equal(read('pkg/src/__tests__/a.test.ts').includes('@vertz/test'), true);
    const text = lines.join('\n');
    assert.match(text, /1 file would change/);
    assert.match(text, /pkg\/src\/__tests__\/a\.test\.ts:3: \[bun-api\] Bun\.file/);
  });

  it('reports flag lines of the rewritten file when writing', () => {
    write(
      'pkg/src/__tests__/e.test.ts',
      `import {\n  mock,\n  it,\n} from '@vertz/test';\nBun.file('x');\n`,
    );
    main(['pkg/src/__tests__/e.test.ts'], io());
    assert.match(lines.join('\n'), /e\.test\.ts:4: \[bun-api\]/);
  });

  it('writes changes and skips node_modules and dist', () => {
    const code = main(['pkg'], io());
    assert.equal(code, 0);
    assert.equal(
      read('pkg/src/__tests__/a.test.ts'),
      `import { vi } from 'vitest';\nconst f = vi.fn();\nBun.file('x');\n`,
    );
    assert.equal(read('pkg/src/b.ts'), `export const b = 1;\n`);
    assert.equal(read('pkg/node_modules/dep/c.test.ts').includes('@vertz/test'), true);
    assert.equal(read('pkg/dist/d.test.ts').includes('@vertz/test'), true);
  });

  it('accepts individual files', () => {
    main(['pkg/src/__tests__/a.test.ts'], io());
    assert.equal(
      read('pkg/src/__tests__/a.test.ts').startsWith(`import { vi } from 'vitest';`),
      true,
    );
  });
});

describe('flag line numbers', () => {
  it('also reports where the flag lands in the rewritten file (outputLine)', () => {
    const src = `import {\n  it,\n  mock,\n  spyOn,\n} from '@vertz/test';\nmock(); spyOn(a, 'b');\nBun.file('x');\n`;
    const out = run(src);
    assert.deepEqual(
      out.flags.map((f) => [f.line, f.outputLine, f.kind]),
      [[7, 6, 'bun-api']],
    );
    assert.equal(out.output.split('\n')[5], `Bun.file('x');`);
  });
});

describe('CLI errors', () => {
  it('reports a missing path and exits 1 without throwing', () => {
    const lines = [];
    const code = main(['does/not/exist'], { cwd: tmpdir(), log: (l) => lines.push(l) });
    assert.equal(code, 1);
    assert.match(lines.join('\n'), /not found: does\/not\/exist/);
  });
});

describe('mixed vitest and @vertz/test imports', () => {
  it('does not import a name twice when vitest already provides it', () => {
    const src = `import { vi } from 'vitest';\nimport { describe, mock, vi } from '@vertz/test';\nmock();\n`;
    assert.equal(
      run(src).output,
      `import { vi } from 'vitest';\nimport { describe } from 'vitest';\nvi.fn();\n`,
    );
  });

  it('flags a comment inside an import list it had to rewrite', () => {
    const src = `import {\n  it, // the runner\n  mock,\n} from '@vertz/test';\nmock();\n`;
    assert.deepEqual(
      run(src).flags.map((f) => [f.line, f.kind]),
      [[1, 'import']],
    );
  });
});
