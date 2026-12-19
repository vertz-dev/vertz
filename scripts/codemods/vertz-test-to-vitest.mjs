#!/usr/bin/env node
// Codemod: migrate test files from `@vertz/test` (the vtz test runner) to Vitest.
//
//   node scripts/codemods/vertz-test-to-vitest.mjs <dir-or-file...> [--dry-run]
//
// AST-based (TypeScript compiler API). Edits are applied by text offset, so formatting and
// comments outside the edited ranges are preserved. Safe to re-run: a second run makes no edits.
// Anything that cannot be rewritten mechanically is reported as a FLAG (`path:line: [kind] why`).

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ts = await loadTypeScript();

async function loadTypeScript() {
  try {
    return (await import('typescript')).default;
  } catch {
    // Fall back to the caller's workspace (e.g. a package-local typescript install).
    const require = createRequire(`${process.cwd()}/noop.js`);
    return require('typescript');
  }
}

const VERTZ_TEST = '@vertz/test';

export function transformSource(source, fileName) {
  const ctx = createContext(source, fileName);
  analyzeImports(ctx);
  flagOtherVertzTestUses(ctx);
  ctx.testish = isTestish(ctx);
  collectReferences(ctx);
  rewriteMockAndSpyOn(ctx);
  rewriteMockFunctionTypes(ctx);
  if (ctx.testish) hoistMockFactoryCaptures(ctx);
  if (ctx.testish) rewriteMatchers(ctx);
  if (ctx.testish) rewriteImportMeta(ctx);
  if (ctx.testish) flagRuntimeApis(ctx);
  if (ctx.testish) flagConstructorMocks(ctx);
  if (ctx.testish) importInjectedGlobals(ctx);
  rewriteImports(ctx);
  return finish(ctx);
}

// ---------------------------------------------------------------------------
// Context: parsed file, checker, collected edits and flags
// ---------------------------------------------------------------------------

function createContext(source, fileName) {
  const ext = /\.(mts|cts|tsx|ts)$/.exec(fileName)?.[1] ?? 'ts';
  const virtualName = `/__codemod__/file.${ext}`;
  const sf = ts.createSourceFile(virtualName, source, ts.ScriptTarget.Latest, true);
  const host = {
    getSourceFile: (name) => (name === virtualName ? sf : undefined),
    writeFile() {},
    getDefaultLibFileName: () => '/__codemod__/lib.d.ts',
    useCaseSensitiveFileNames: () => true,
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: () => '/__codemod__',
    getNewLine: () => '\n',
    fileExists: (name) => name === virtualName,
    readFile: (name) => (name === virtualName ? source : undefined),
    directoryExists: () => true,
    getDirectories: () => [],
  };
  const program = ts.createProgram({
    rootNames: [virtualName],
    options: { noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.Latest },
    host,
  });
  return {
    source,
    fileName,
    sf,
    checker: program.getTypeChecker(),
    edits: [],
    counts: {},
    flags: [],
    // Import bookkeeping (filled by analyzeImports)
    vertzImports: [],
    vitestImport: null,
    importSpecs: new Map(),
    viLocal: 'vi',
    // Names that must end up imported from 'vitest'
    need: new Set(),
    refs: [],
  };
}

// `kind` names the edit in the summary; pass `null` for the second half of a paired edit so
// it is applied but not counted twice.
function addEdit(ctx, kind, start, end, text) {
  ctx.edits.push({ kind, start, end, text });
}

function finish(ctx) {
  // Apply right-to-left. At the same start, replacements go before zero-width insertions so
  // that an insertion ends up in front of the replaced text.
  const edits = [...ctx.edits].sort(
    (a, b) => b.start - a.start || b.end - b.start - (a.end - a.start),
  );
  let output = ctx.source;
  let floor = Number.POSITIVE_INFINITY;
  const applied = [];
  for (const edit of edits) {
    if (edit.end > floor) {
      flag(ctx, edit.start, 'internal', `overlapping ${edit.kind ?? ''} edit skipped; fix by hand`);
      continue;
    }
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
    floor = edit.start;
    applied.push(edit);
    if (edit.kind) ctx.counts[edit.kind] = (ctx.counts[edit.kind] ?? 0) + 1;
  }
  const lineOf = (text, pos) => text.slice(0, pos).split('\n').length;
  const flags = dedupeFlags(
    ctx.flags.map(({ pos, kind, reason }) => ({
      line: lineOf(ctx.source, pos),
      outputLine: lineOf(output, mapPosition(applied, pos)),
      kind,
      reason,
    })),
  );
  return { output, changed: output !== ctx.source, edits: ctx.counts, flags };
}

// Where does `pos` of the original text end up after `applied` edits?
function mapPosition(applied, pos) {
  let delta = 0;
  for (const edit of applied) {
    if (edit.end <= pos) delta += edit.text.length - (edit.end - edit.start);
    else if (edit.start < pos) return edit.start + delta;
  }
  return pos + delta;
}

function flag(ctx, pos, kind, reason) {
  ctx.flags.push({ pos, kind, reason });
}

function dedupeFlags(flags) {
  const seen = new Set();
  return flags
    .filter((f) => {
      const key = `${f.line}|${f.kind}|${f.reason}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.line - b.line);
}

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------

function isVertzTestSpecifier(text) {
  return text === VERTZ_TEST || text.startsWith(`${VERTZ_TEST}/`);
}

function namedElements(decl) {
  const bindings = decl.importClause?.namedBindings;
  return bindings && ts.isNamedImports(bindings) ? [...bindings.elements] : [];
}

function analyzeImports(ctx) {
  for (const stmt of ctx.sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const from = stmt.moduleSpecifier.text;
    let origin;
    if (from === VERTZ_TEST) {
      origin = 'vertz';
      ctx.vertzImports.push(stmt);
      flagUnsupportedImportShape(ctx, stmt);
    } else if (isVertzTestSpecifier(from)) {
      flag(ctx, stmt.getStart(), 'import', `'${from}' has no Vitest equivalent; rewrite by hand`);
      continue;
    } else if (from === 'vitest') {
      origin = 'vitest';
      if (!ctx.vitestImport && !stmt.importClause?.isTypeOnly && namedElements(stmt).length > 0) {
        ctx.vitestImport = stmt;
      }
    } else {
      continue;
    }
    for (const el of namedElements(stmt)) {
      const imported = (el.propertyName ?? el.name).text;
      ctx.importSpecs.set(el, { origin, imported, local: el.name.text });
      if (imported === 'vi' && !el.isTypeOnly && !stmt.importClause.isTypeOnly) {
        ctx.viLocal = el.name.text;
      }
    }
  }
}

// Exports of @vertz/test that map onto Vitest (same name) or that the codemod rewrites.
const PASSTHROUGH_EXPORTS = new Set([
  'afterAll',
  'afterEach',
  'assertType',
  'beforeAll',
  'beforeEach',
  'describe',
  'expect',
  'expectTypeOf',
  'it',
  'suite',
  'test',
  'vi',
]);

function flagUnsupportedImportShape(ctx, stmt) {
  const clause = stmt.importClause;
  if (!clause) return;
  if (clause.name) {
    flag(
      ctx,
      stmt.getStart(),
      'import',
      'default import of @vertz/test; Vitest has no default export',
    );
  }
  if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
    flag(
      ctx,
      stmt.getStart(),
      'import',
      'namespace import of @vertz/test; members such as mock/spyOn are not rewritten',
    );
  }
  for (const el of namedElements(stmt)) {
    const imported = (el.propertyName ?? el.name).text;
    if (PASSTHROUGH_EXPORTS.has(imported) || DROPPED_IMPORTS.has(imported)) continue;
    if (imported === 'MockFunction') continue;
    flag(ctx, el.getStart(), 'import', `@vertz/test export '${imported}' has no Vitest mapping`);
  }
}

function flagOtherVertzTestUses(ctx) {
  for (const stmt of ctx.sf.statements) {
    if (
      ts.isExportDeclaration(stmt) &&
      stmt.moduleSpecifier &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      isVertzTestSpecifier(stmt.moduleSpecifier.text)
    ) {
      flag(
        ctx,
        stmt.getStart(),
        'import',
        're-export from @vertz/test; point it at vitest by hand',
      );
    }
  }
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const arg = node.arguments[0];
      const dynamic =
        node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require');
      if (dynamic && ts.isStringLiteralLike(arg) && isVertzTestSpecifier(arg.text)) {
        flag(ctx, node.getStart(), 'import', 'dynamic import of @vertz/test; rewrite by hand');
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ctx.sf);
}

// Which Vitest exports does the file still import as values after the rewrite?
function keptImportedNames(ctx) {
  const names = new Set();
  for (const [el, info] of ctx.importSpecs) {
    if (info.origin === 'vertz' && DROPPED_IMPORTS.has(info.imported)) continue;
    if (el.isTypeOnly || el.parent.parent.isTypeOnly) continue;
    names.add(info.imported);
  }
  return names;
}

const DROPPED_IMPORTS = new Set(['mock', 'spyOn']);

function rewriteImports(ctx) {
  const already = keptImportedNames(ctx);
  const additions = [...ctx.need].filter((name) => !already.has(name)).sort();
  const target =
    ctx.vertzImports.find((d) => !d.importClause?.isTypeOnly && namedElements(d).length > 0) ??
    ctx.vitestImport;

  // Local names that some other import already binds from 'vitest' (avoid duplicate bindings
  // once every @vertz/test import points at vitest too).
  const claimed = new Set();
  for (const [el, info] of ctx.importSpecs) {
    if (info.origin === 'vitest') claimed.add(`${info.imported} as ${info.local}`);
  }
  for (const decl of ctx.vertzImports) {
    const spec = decl.moduleSpecifier;
    const quote = ctx.source[spec.getStart()];
    addEdit(ctx, 'import-source', spec.getStart(), spec.end, `${quote}vitest${quote}`);
    const extra = decl === target ? additions : [];
    rewriteSpecifierList(ctx, decl, extra, claimed);
  }
  if (target && !ctx.vertzImports.includes(target)) {
    rewriteSpecifierList(ctx, target, additions, new Set());
  }
  if (!target && additions.length > 0) insertVitestImport(ctx, additions);
}

function insertVitestImport(ctx, names) {
  const first = ctx.sf.statements.find((s) => ts.isImportDeclaration(s)) ?? ctx.sf.statements[0];
  const at = first ? first.getStart() : ctx.source.length;
  addEdit(ctx, 'import-added', at, at, `import { ${names.join(', ')} } from 'vitest';\n`);
}

function rewriteSpecifierList(ctx, decl, additions, claimed) {
  const elements = namedElements(decl);
  if (elements.length === 0) return;
  const original = elements.map((el) => el.getText());
  const kept = [];
  for (const el of elements) {
    const info = ctx.importSpecs.get(el);
    if (info.origin === 'vertz' && DROPPED_IMPORTS.has(info.imported)) continue;
    if (info.origin === 'vertz') {
      const key = `${info.imported} as ${info.local}`;
      if (claimed.has(key)) continue;
      claimed.add(key);
    }
    if (info.origin === 'vertz' && info.imported === 'MockFunction') {
      const mapped = mockFunctionSpecifier(ctx, el);
      if (mapped) kept.push({ text: mapped, key: el.name.text.toLowerCase() });
      continue;
    }
    kept.push({ text: el.getText(), key: el.name.text.toLowerCase() });
  }
  for (const name of additions) {
    const key = name.toLowerCase();
    const at = kept.findIndex((k) => k.key > key);
    const entry = { text: name, key };
    if (at === -1) kept.push(entry);
    else kept.splice(at, 0, entry);
  }
  const next = kept.map((k) => k.text);
  if (next.join(',') === original.join(',')) return;
  if (next.length === 0 && !decl.importClause.name) {
    removeStatement(ctx, decl, 'import-removed');
    return;
  }

  const bindings = decl.importClause.namedBindings;
  const listText = ctx.source.slice(bindings.getStart(), bindings.end);
  if (/\/\/|\/\*/.test(listText)) {
    flag(
      ctx,
      decl.getStart(),
      'import',
      'comment inside the import list was dropped by the rewrite',
    );
  }
  let replacement;
  if (listText.includes('\n')) {
    const firstStart = elements[0].getStart();
    const lineStart = ctx.source.lastIndexOf('\n', firstStart) + 1;
    const indent = ctx.source.slice(lineStart, firstStart);
    const closeIndent = /^[ \t]*/.exec(
      ctx.source.slice(ctx.source.lastIndexOf('\n', decl.getStart()) + 1),
    )[0];
    replacement = `{\n${next.map((t) => `${indent}${t},`).join('\n')}\n${closeIndent}}`;
  } else {
    replacement = `{ ${next.join(', ')} }`;
  }
  addEdit(ctx, 'import-specifiers', bindings.getStart(), bindings.end, replacement);
}

function removeStatement(ctx, stmt, kind) {
  let end = stmt.end;
  if (ctx.source[end] === '\n') end += 1;
  // Drop the import-source edit queued for this statement: the whole statement goes.
  ctx.edits = ctx.edits.filter((e) => e.start < stmt.getStart() || e.end > stmt.end);
  addEdit(ctx, kind, stmt.getStart(), end, '');
}

// ---------------------------------------------------------------------------
// References: identifiers that resolve to a @vertz/test / vitest import, or to nothing (a
// global that vtz injected)
// ---------------------------------------------------------------------------

const INJECTED_GLOBALS = [
  'afterAll',
  'afterEach',
  'beforeAll',
  'beforeEach',
  'describe',
  'expect',
  'expectTypeOf',
  'it',
  'mock',
  'spyOn',
  'test',
  'vi',
];

function declarationOf(ctx, id) {
  const sym =
    ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id
      ? ctx.checker.getShorthandAssignmentValueSymbol(id.parent)
      : ctx.checker.getSymbolAtLocation(id);
  if (!sym) return undefined;
  return sym.declarations?.[0] ?? null;
}

function isReferencePosition(id) {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if (ts.isQualifiedName(p) && p.right === id) return false;
  if (
    ts.isImportSpecifier(p) ||
    ts.isExportSpecifier(p) ||
    ts.isImportClause(p) ||
    ts.isNamespaceImport(p) ||
    ts.isLabeledStatement(p) ||
    ts.isBreakOrContinueStatement(p) ||
    ts.isMetaProperty(p) ||
    ts.isJsxAttribute(p)
  ) {
    return false;
  }
  if (ts.isBindingElement(p) && p.propertyName === id) return false;
  if ('name' in p && p.name === id && !ts.isShorthandPropertyAssignment(p)) return false;
  return true;
}

function collectReferences(ctx) {
  const interesting = new Set(INJECTED_GLOBALS);
  for (const info of ctx.importSpecs.values()) interesting.add(info.local);
  const visit = (node) => {
    if (ts.isIdentifier(node) && interesting.has(node.text) && isReferencePosition(node)) {
      const decl = declarationOf(ctx, node);
      if (decl === undefined) {
        if (ctx.testish) ctx.refs.push({ id: node, origin: 'global', name: node.text });
      } else if (decl && ts.isImportSpecifier(decl) && ctx.importSpecs.has(decl)) {
        const info = ctx.importSpecs.get(decl);
        ctx.refs.push({ id: node, origin: info.origin, name: info.imported });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ctx.sf);
}

// ---------------------------------------------------------------------------
// MockFunction → Mock
// ---------------------------------------------------------------------------

// How to spell Vitest's `Mock` in this file: 'Mock' (rename references), 'existing' (the file
// already imports Mock from vitest: rename references, drop the MockFunction import) or 'alias'
// (`Mock` is taken: import `Mock as MockFunction`, leave references alone).
function mockTypeStrategy(ctx) {
  if (ctx.mockStrategy) return ctx.mockStrategy;
  let strategy = 'Mock';
  for (const [el, info] of ctx.importSpecs) {
    if (info.origin === 'vitest' && info.imported === 'Mock' && info.local === 'Mock') {
      strategy = 'existing';
    }
  }
  if (strategy === 'Mock' && hasIdentifier(ctx.sf, 'Mock')) strategy = 'alias';
  ctx.mockStrategy = strategy;
  return strategy;
}

function hasIdentifier(root, name) {
  let found = false;
  const visit = (node) => {
    if (found) return;
    if (ts.isIdentifier(node) && node.text === name) found = true;
    else ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

function mockFunctionSpecifier(ctx, el) {
  const typePrefix = el.isTypeOnly ? 'type ' : '';
  if (el.propertyName) return `${typePrefix}Mock as ${el.name.text}`;
  const strategy = mockTypeStrategy(ctx);
  if (strategy === 'existing') return null;
  if (strategy === 'alias') return `${typePrefix}Mock as MockFunction`;
  return `${typePrefix}Mock`;
}

function rewriteMockFunctionTypes(ctx) {
  for (const ref of ctx.refs) {
    if (ref.origin !== 'vertz' || ref.name !== 'MockFunction') continue;
    const { id } = ref;
    const aliased = id.text !== 'MockFunction';
    if (!aliased && mockTypeStrategy(ctx) !== 'alias') {
      addEdit(ctx, 'MockFunction', id.getStart(), id.end, 'Mock');
    }
    const parent = id.parent;
    if (!ts.isTypeReferenceNode(parent) || parent.typeName !== id) continue;
    const args = parent.typeArguments;
    if (!args || !(args.length >= 2 || ts.isTupleTypeNode(args[0]))) continue;
    const params = args[0].getText();
    const returns = args[1]?.getText() ?? 'unknown';
    const gt = ctx.source.indexOf('>', args.end);
    addEdit(ctx, 'MockFunction', args.pos - 1, gt + 1, `<(...args: ${params}) => ${returns}>`);
  }
}

// ---------------------------------------------------------------------------
// vi.mock factories: Vitest hoists vi.mock() above every import and declaration, so a factory
// that reads a module-scope const hits the TDZ. Wrap such consts in vi.hoisted when their
// initializer only needs Vitest itself; flag everything else.
// ---------------------------------------------------------------------------

function isFunctionLike(node) {
  return (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessor(node) ||
    ts.isSetAccessor(node) ||
    ts.isConstructorDeclaration(node)
  );
}

// Value references under `root`. `nested` is true when the reference sits inside a function
// nested in `root` (it only runs when that function is called, not while `root` evaluates).
function valueReferences(ctx, root) {
  const out = [];
  const visit = (node, nested) => {
    if (ts.isTypeNode(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) {
      return;
    }
    if (ts.isIdentifier(node) && isReferencePosition(node)) {
      out.push({ id: node, nested });
      return;
    }
    const inner = nested || (node !== root && isFunctionLike(node));
    ts.forEachChild(node, (child) => visit(child, inner));
  };
  if (isFunctionLike(root)) {
    // The factory itself runs when the mocked module loads: its body is "direct".
    for (const p of root.parameters) visit(p, false);
    if (root.body) visit(root.body, false);
  } else {
    visit(root, false);
  }
  return out;
}

// Classify what a reference resolves to at module scope.
function moduleBinding(ctx, id) {
  const decl = declarationOf(ctx, id);
  if (!decl) return { kind: 'none' };
  if (ts.isImportSpecifier(decl) || ts.isImportClause(decl) || ts.isNamespaceImport(decl)) {
    const info = ctx.importSpecs.get(decl);
    return info ? { kind: 'test-import' } : { kind: 'import', decl };
  }
  if (ts.isVariableDeclaration(decl) && isTopLevelVariable(decl)) return { kind: 'variable', decl };
  if (ts.isBindingElement(decl)) {
    let root = decl;
    while (root && !ts.isVariableDeclaration(root)) root = root.parent;
    if (root && isTopLevelVariable(root)) {
      return isViHoistedCall(root.initializer) ? { kind: 'test-import' } : { kind: 'other', decl };
    }
    return { kind: 'none' };
  }
  if (decl.parent === ctx.sf) {
    if (ts.isFunctionDeclaration(decl)) return { kind: 'function', decl };
    return { kind: 'other', decl };
  }
  return { kind: 'none' };
}

function isTopLevelVariable(decl) {
  const statement = decl.parent?.parent;
  return statement && ts.isVariableStatement(statement) && ts.isSourceFile(statement.parent);
}

function isViHoistedCall(node) {
  return (
    node &&
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'hoisted'
  );
}

function findViMockCalls(ctx) {
  const byId = new Map(ctx.refs.map((r) => [r.id, r]));
  const calls = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const target = node.expression.expression;
      const member = node.expression.name.text;
      const ref = ts.isIdentifier(target) ? byId.get(target) : undefined;
      if (
        ref &&
        ((ref.name === 'vi' && member === 'mock') || (ref.name === 'mock' && member === 'module'))
      ) {
        calls.push(node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ctx.sf);
  return calls;
}

function hoistMockFactoryCaptures(ctx) {
  ctx.hoisted = new Map(); // VariableDeclaration -> { ok, reason }
  for (const call of findViMockCalls(ctx)) {
    const topLevel = ts.isExpressionStatement(call.parent) && ts.isSourceFile(call.parent.parent);
    if (!topLevel) {
      flag(
        ctx,
        call.getStart(),
        'vi-mock-nested',
        'vi.mock inside a block is still hoisted to the top of the file by Vitest; use vi.doMock if it must run here',
      );
    }
    const factory = call.arguments[1];
    if (!factory) continue;
    for (const { id, nested } of valueReferences(ctx, factory)) {
      if (nested) continue;
      const binding = moduleBinding(ctx, id);
      const where = id.getStart();
      if (binding.kind === 'variable') {
        const result = hoistVariable(ctx, binding.decl, new Set());
        if (!result.ok) {
          flag(
            ctx,
            where,
            'vi-mock-factory',
            `vi.mock factory reads '${id.text}', which Vitest hoists it above; ${result.reason} — move it into vi.hoisted by hand`,
          );
        }
      } else if (binding.kind === 'import') {
        flag(
          ctx,
          where,
          'vi-mock-factory',
          `vi.mock factory reads import '${id.text}'; Vitest runs the factory before imports — use vi.importActual or import inside the factory`,
        );
      } else if (binding.kind === 'other') {
        flag(
          ctx,
          where,
          'vi-mock-factory',
          `vi.mock factory reads module-scope '${id.text}', which is not initialized when Vitest hoists the factory`,
        );
      }
    }
  }
}

function hoistVariable(ctx, decl, visiting) {
  if (ctx.hoisted.has(decl)) return ctx.hoisted.get(decl);
  if (visiting.has(decl)) return { ok: false, reason: 'its initializer is circular' };
  visiting.add(decl);
  const result = checkHoistable(ctx, decl, visiting);
  ctx.hoisted.set(decl, result);
  if (result.ok && !isViHoistedCall(decl.initializer)) {
    const init = decl.initializer;
    const object = ts.isObjectLiteralExpression(init);
    ctx.need.add('vi');
    addEdit(
      ctx,
      'vi-hoisted',
      init.getStart(),
      init.getStart(),
      `${ctx.viLocal}.hoisted(() => ${object ? '(' : ''}`,
    );
    addEdit(ctx, null, init.end, init.end, object ? '))' : ')');
  }
  return result;
}

function checkHoistable(ctx, decl, visiting) {
  const list = decl.parent;
  if (!(list.flags & ts.NodeFlags.Const)) return { ok: false, reason: 'it is not a const' };
  if (list.declarations.length !== 1) return { ok: false, reason: 'it shares a declaration list' };
  if (!ts.isIdentifier(decl.name)) return { ok: false, reason: 'it is destructured' };
  if (!decl.initializer) return { ok: false, reason: 'it has no initializer' };
  if (isViHoistedCall(decl.initializer)) return { ok: true };
  for (const { id, nested } of valueReferences(ctx, decl.initializer)) {
    const binding = moduleBinding(ctx, id);
    if (binding.kind === 'none' || binding.kind === 'test-import') continue;
    if (binding.kind === 'import') {
      return { ok: false, reason: `its initializer uses import '${id.text}'` };
    }
    if (nested) continue;
    if (binding.kind === 'variable' && binding.decl.pos < decl.pos) {
      const dep = hoistVariable(ctx, binding.decl, visiting);
      if (dep.ok) continue;
      return { ok: false, reason: `its initializer uses '${id.text}' (${dep.reason})` };
    }
    return { ok: false, reason: `its initializer uses '${id.text}'` };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Matchers that bun:test / jest-extended have and Vitest lacks
// ---------------------------------------------------------------------------

const MATCHER_REWRITES = {
  toBeFunction: "toBeTypeOf('function')",
  toBeString: "toBeTypeOf('string')",
  toBeNumber: "toBeTypeOf('number')",
  toBeBoolean: "toBeTypeOf('boolean')",
  toBeSymbol: "toBeTypeOf('symbol')",
  toBeTrue: 'toBe(true)',
  toBeFalse: 'toBe(false)',
  toBeArray: 'toSatisfy(Array.isArray)',
};

const UNSUPPORTED_MATCHERS = new Set([
  'toBeArrayOfSize',
  'toBeDate',
  'toBeEmpty',
  'toBeEmptyObject',
  'toBeEven',
  'toBeFinite',
  'toBeInteger',
  'toBeNegative',
  'toBeNil',
  'toBeObject',
  'toBeOdd',
  'toBePositive',
  'toBeValidDate',
  'toBeWithin',
  'toContainAllKeys',
  'toContainAnyKeys',
  'toContainKey',
  'toContainKeys',
  'toContainValue',
  'toContainValues',
  'toEndWith',
  'toEqualIgnoringWhitespace',
  'toInclude',
  'toIncludeRepeated',
  'toStartWith',
]);

const CHAIN_MODIFIERS = new Set(['not', 'resolves', 'rejects']);

function isExpectChain(expectIds, receiver) {
  let node = receiver;
  while (ts.isPropertyAccessExpression(node) && CHAIN_MODIFIERS.has(node.name.text)) {
    node = node.expression;
  }
  if (!ts.isCallExpression(node)) return false;
  let callee = node.expression;
  if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'soft')
    callee = callee.expression;
  return ts.isIdentifier(callee) && expectIds.has(callee);
}

function rewriteMatchers(ctx) {
  const expectIds = new Set(ctx.refs.filter((r) => r.name === 'expect').map((r) => r.id));
  if (expectIds.size === 0) return;
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { name, expression: receiver } = node.expression;
      const matcher = name.text;
      const known = Object.hasOwn(MATCHER_REWRITES, matcher) || UNSUPPORTED_MATCHERS.has(matcher);
      if (known && isExpectChain(expectIds, receiver)) {
        if (Object.hasOwn(MATCHER_REWRITES, matcher) && node.arguments.length === 0) {
          addEdit(ctx, 'matcher', name.getStart(), node.end, MATCHER_REWRITES[matcher]);
        } else {
          flag(
            ctx,
            name.getStart(),
            'matcher',
            `.${matcher}() is not a Vitest matcher; rewrite by hand`,
          );
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ctx.sf);
}

// ---------------------------------------------------------------------------
// import.meta (Bun → Node)
// ---------------------------------------------------------------------------

const IMPORT_META_RENAMES = { dir: 'dirname', path: 'filename' };
const IMPORT_META_FLAGS = {
  file: 'import.meta.file is Bun-only; use path.basename(import.meta.filename)',
  main: 'import.meta.main is Bun-only; rewrite by hand',
};

function rewriteImportMeta(ctx) {
  const visit = (node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isMetaProperty(node.expression) &&
      node.expression.keywordToken === ts.SyntaxKind.ImportKeyword
    ) {
      const prop = node.name.text;
      if (Object.hasOwn(IMPORT_META_RENAMES, prop)) {
        addEdit(ctx, 'import-meta', node.name.getStart(), node.name.end, IMPORT_META_RENAMES[prop]);
      } else if (Object.hasOwn(IMPORT_META_FLAGS, prop)) {
        flag(ctx, node.getStart(), 'import-meta', IMPORT_META_FLAGS[prop]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ctx.sf);
}

// ---------------------------------------------------------------------------
// Bun / vtz runtime APIs: report only
// ---------------------------------------------------------------------------

const RUNTIME_NAME_RE = /bun|vtz/i;
const CONDITIONAL_MODIFIERS = new Set(['skipIf', 'runIf', 'if', 'todoIf']);
const TEST_FUNCTIONS = new Set(['describe', 'it', 'test']);

function flagRuntimeApis(ctx) {
  const bun = (node, what) =>
    flag(ctx, node.getStart(), 'bun-api', `${what} does not exist on Node; rewrite with Node APIs`);
  const vtz = (node, what) =>
    flag(ctx, node.getStart(), 'vtz-api', `${what} is vtz-only; rewrite or delete`);

  for (const stmt of ctx.sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const from = stmt.moduleSpecifier.text;
      if (from === 'bun' || from.startsWith('bun:')) bun(stmt, `import from '${from}'`);
    }
  }

  const visit = (node) => {
    if (ts.isIdentifier(node)) {
      if (
        node.text === 'Bun' &&
        isReferencePosition(node) &&
        declarationOf(ctx, node) === undefined
      ) {
        const p = node.parent;
        const member =
          (ts.isPropertyAccessExpression(p) || ts.isQualifiedName(p)) &&
          (p.expression ?? p.left) === node
            ? `Bun.${(p.name ?? p.right).text}`
            : 'the Bun global';
        bun(node, member);
      } else if (node.text.startsWith('__vtz_')) {
        const resolved = isReferencePosition(node) ? declarationOf(ctx, node) : undefined;
        if (resolved === undefined) vtz(node, node.text);
      }
    } else if (ts.isPropertyAccessExpression(node) && node.name.text === 'Bun') {
      if (ts.isIdentifier(node.expression) && node.expression.text === 'globalThis') {
        bun(node, 'globalThis.Bun');
      }
    } else if (ts.isStringLiteral(node)) {
      if (node.text === 'Bun' && isInOperand(node)) bun(node, "'Bun' in globalThis");
      else if (node.text.startsWith('__vtz_')) vtz(node, `'${node.text}'`);
    } else if (ts.isCallExpression(node) && isConditionalTestModifier(node.expression)) {
      if (node.arguments.some((arg) => mentionsRuntime(arg))) {
        flag(
          ctx,
          node.getStart(),
          'runtime-skip',
          `${node.expression.getText()}(...) is gated on Bun/vtz detection; on Node the condition flips (tests newly skip or newly run) — review`,
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ctx.sf);
}

function isInOperand(node) {
  const p = node.parent;
  return (
    ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InKeyword && p.left === node
  );
}

function isConditionalTestModifier(callee) {
  return (
    ts.isPropertyAccessExpression(callee) &&
    CONDITIONAL_MODIFIERS.has(callee.name.text) &&
    ts.isIdentifier(callee.expression) &&
    TEST_FUNCTIONS.has(callee.expression.text)
  );
}

function mentionsRuntime(node) {
  if (ts.isIdentifier(node)) return RUNTIME_NAME_RE.test(node.text);
  if (ts.isStringLiteral(node)) return RUNTIME_NAME_RE.test(node.text);
  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && mentionsRuntime(child)) found = true;
  });
  return found;
}

// ---------------------------------------------------------------------------
// Constructor mocks: Vitest 4 throws "<arrow> is not a constructor" when a mock whose
// implementation is an arrow function is called with `new`. Report only.
// ---------------------------------------------------------------------------

const IMPLEMENTATION_SETTERS = new Set(['mockImplementation', 'mockImplementationOnce']);
const isCapitalized = (text) => /^[A-Z]/.test(text);

// 'fn' for mock()/vi.fn(), 'spyOn' for spyOn()/vi.spyOn(), else null.
function mockCallKind(byId, call) {
  if (!ts.isCallExpression(call)) return null;
  const callee = call.expression;
  if (ts.isIdentifier(callee)) {
    const ref = byId.get(callee);
    if (ref?.name === 'mock' && ref.origin !== 'vitest') return 'fn';
    if (ref?.name === 'spyOn' && ref.origin !== 'vitest') return 'spyOn';
    return null;
  }
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
    const ref = byId.get(callee.expression);
    if (ref?.name !== 'vi') return null;
    if (callee.name.text === 'fn') return 'fn';
    if (callee.name.text === 'spyOn') return 'spyOn';
  }
  return null;
}

function spiesOnCapitalized(call) {
  const key = call.arguments[1];
  return key && ts.isStringLiteralLike(key) && isCapitalized(key.text);
}

function unwrapExpression(node) {
  let n = node;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) {
    n = n.expression;
  }
  return n;
}

// The mock-creating call at the root of `const x = mock(...).mockReturnValue(...) as T`.
function rootMockCall(byId, init) {
  let node = unwrapExpression(init);
  while (ts.isCallExpression(node)) {
    if (mockCallKind(byId, node)) return node;
    if (!ts.isPropertyAccessExpression(node.expression)) return null;
    node = unwrapExpression(node.expression.expression);
  }
  return null;
}

function flagConstructorMocks(ctx) {
  const byId = new Map(ctx.refs.map((r) => [r.id, r]));
  const report = (node) =>
    flag(
      ctx,
      node.getStart(),
      'constructor-mock',
      'arrow-function mock implementation looks like it is called with `new`; Vitest 4 needs a function or class',
    );

  const mockVars = new Map(); // VariableDeclaration -> { root, constructed }
  const constructedDecls = new Set();
  const setterCalls = []; // { decl, call }

  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const root = rootMockCall(byId, node.initializer);
      if (root) {
        const constructed =
          isCapitalized(node.name.text) ||
          (mockCallKind(byId, root) === 'spyOn' && spiesOnCapitalized(root));
        mockVars.set(node, { root, constructed });
      }
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left)
    ) {
      const root = rootMockCall(byId, node.right);
      const decl = root && declarationOf(ctx, node.left);
      if (decl && mockCallKind(byId, root) === 'spyOn' && spiesOnCapitalized(root)) {
        constructedDecls.add(decl);
      }
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      const decl = declarationOf(ctx, node.expression);
      if (decl) constructedDecls.add(decl);
    }
    if (ts.isPropertyAssignment(node) && isCapitalized(node.name.getText())) {
      const value = unwrapExpression(node.initializer);
      if (ts.isIdentifier(value)) {
        const decl = declarationOf(ctx, value);
        if (decl) constructedDecls.add(decl);
      } else if (mockCallKind(byId, value) === 'fn' && isArrow(value.arguments[0])) {
        report(value.arguments[0]);
      }
    }
    if (ts.isShorthandPropertyAssignment(node) && isCapitalized(node.name.text)) {
      const decl = declarationOf(ctx, node.name);
      if (decl) constructedDecls.add(decl);
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      IMPLEMENTATION_SETTERS.has(node.expression.name.text) &&
      isArrow(node.arguments[0])
    ) {
      const receiver = unwrapExpression(node.expression.expression);
      if (ts.isIdentifier(receiver)) {
        const decl = declarationOf(ctx, receiver);
        if (decl) setterCalls.push({ decl, call: node });
      } else if (mockCallKind(byId, receiver) === 'spyOn' && spiesOnCapitalized(receiver)) {
        report(node.arguments[0]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ctx.sf);

  const isConstructed = (decl) => constructedDecls.has(decl) || mockVars.get(decl)?.constructed;
  for (const [decl, info] of mockVars) {
    if (!isConstructed(decl)) continue;
    if (mockCallKind(byId, info.root) === 'fn' && isArrow(info.root.arguments[0])) {
      report(info.root.arguments[0]);
    }
  }
  for (const setter of setterCalls) {
    if (isConstructed(setter.decl)) report(setter.call.arguments[0]);
  }
}

function isArrow(node) {
  return node !== undefined && ts.isArrowFunction(unwrapExpression(node));
}

// ---------------------------------------------------------------------------
// Test-file detection and injected globals
// ---------------------------------------------------------------------------

const TEST_FILE_RE = /\.(test|spec|tests|test-d|local|bench)\.[cm]?tsx?$/;

export function isTestFileName(fileName) {
  const normalized = fileName.replaceAll('\\', '/');
  return TEST_FILE_RE.test(normalized) || /(^|\/)__(tests|mocks)__\//.test(normalized);
}

function isTestish(ctx) {
  return isTestFileName(ctx.fileName) || ctx.vertzImports.length > 0 || ctx.vitestImport !== null;
}

function importInjectedGlobals(ctx) {
  for (const ref of ctx.refs) {
    if (ref.origin !== 'global' || DROPPED_IMPORTS.has(ref.name)) continue;
    ctx.need.add(ref.name);
  }
}

// ---------------------------------------------------------------------------
// mock / spyOn
// ---------------------------------------------------------------------------

// bun:test `mock.<member>` → Vitest `vi.<member>`
const MOCK_MEMBERS = {
  module: 'mock',
  restore: 'restoreAllMocks',
  clearAllMocks: 'clearAllMocks',
  resetAllMocks: 'resetAllMocks',
  restoreAllMocks: 'restoreAllMocks',
};

function rewriteMockReference(ctx, id) {
  const parent = id.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === id) {
    const member = parent.name.text;
    const target = Object.hasOwn(MOCK_MEMBERS, member) ? MOCK_MEMBERS[member] : undefined;
    if (!target) {
      ctx.need.add('vi');
      flag(
        ctx,
        id.getStart(),
        'mock-member',
        `mock.${member} has no Vitest mapping; rewrite by hand`,
      );
      return;
    }
    ctx.need.add('vi');
    addEdit(ctx, 'mock-member', id.getStart(), parent.end, `${ctx.viLocal}.${target}`);
    if (target === 'restoreAllMocks') {
      flag(
        ctx,
        id.getStart(),
        'mock-restore',
        `mock.${member} also cleared call history; ${ctx.viLocal}.restoreAllMocks() only ` +
          `restores spies, so vi.mock()/vi.fn() mocks keep their calls across tests. Add ` +
          `${ctx.viLocal}.clearAllMocks() in beforeEach if assertions read mock calls`,
      );
    }
    return;
  }
  ctx.need.add('vi');
  addEdit(ctx, 'mock-fn', id.getStart(), id.end, `${ctx.viLocal}.fn`);
}

function rewriteMockAndSpyOn(ctx) {
  for (const ref of ctx.refs) {
    if (ref.origin === 'vitest') continue;
    if (ref.name === 'mock') {
      rewriteMockReference(ctx, ref.id);
    } else if (ref.name === 'spyOn') {
      ctx.need.add('vi');
      addEdit(ctx, 'spyOn', ref.id.getStart(), ref.id.end, `${ctx.viLocal}.spyOn`);
    }
  }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const SKIP_DIRS = new Set(['node_modules', 'dist', '.vertz', '.git', '.turbo', 'coverage']);
const SOURCE_RE = /\.(ts|tsx|mts|cts)$/;

function collectFiles(target, out) {
  const stat = statSync(target);
  if (stat.isFile()) {
    if (SOURCE_RE.test(target)) out.push(target);
    return;
  }
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collectFiles(resolve(target, entry.name), out);
    } else if (entry.isFile() && SOURCE_RE.test(entry.name) && !/\.d\.[cm]?ts$/.test(entry.name)) {
      out.push(resolve(target, entry.name));
    }
  }
}

function formatCounts(counts) {
  return Object.entries(counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([kind, n]) => `${kind} ${n}`)
    .join(', ');
}

export function main(argv, { cwd = process.cwd(), log = console.log } = {}) {
  const dryRun = argv.includes('--dry-run');
  const targets = argv.filter((arg) => !arg.startsWith('--'));
  if (targets.length === 0) {
    log('usage: node scripts/codemods/vertz-test-to-vitest.mjs <dir-or-file...> [--dry-run]');
    return 1;
  }
  const files = [];
  for (const target of targets) {
    if (!existsSync(resolve(cwd, target))) {
      log(`vertz-test-to-vitest: not found: ${target}`);
      return 1;
    }
    collectFiles(resolve(cwd, target), files);
  }

  const totals = {};
  const flagTotals = {};
  const changed = [];
  const flagLines = [];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    // Cheap pre-filter: only parse files that can possibly need work.
    if (!source.includes(VERTZ_TEST) && !isTestFileName(file)) continue;
    const rel = relative(cwd, file);
    const result = transformSource(source, rel);
    if (result.changed) {
      changed.push(`  ${rel} (${formatCounts(result.edits)})`);
      for (const [kind, n] of Object.entries(result.edits)) totals[kind] = (totals[kind] ?? 0) + n;
      if (!dryRun) writeFileSync(file, result.output);
    }
    for (const f of result.flags) {
      flagTotals[f.kind] = (flagTotals[f.kind] ?? 0) + 1;
      // Dry run: lines of the file on disk. Write: lines of the rewritten file.
      const line = dryRun ? f.line : f.outputLine;
      flagLines.push(`${rel}:${line}: [${f.kind}] ${f.reason}`);
    }
  }

  const verb = dryRun ? 'would change' : 'changed';
  const noun = changed.length === 1 ? 'file' : 'files';
  log(
    `vertz-test-to-vitest: ${files.length} files scanned, ${changed.length} ${noun} ${verb}${dryRun ? ' (dry run)' : ''}`,
  );
  log(`edits: ${formatCounts(totals) || 'none'}`);
  log(`flags: ${flagLines.length}${flagLines.length ? ` (${formatCounts(flagTotals)})` : ''}`);
  if (changed.length) log(['', `files ${verb}:`, ...changed].join('\n'));
  if (flagLines.length) log(['', 'FLAGS (fix by hand):', ...flagLines].join('\n'));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
