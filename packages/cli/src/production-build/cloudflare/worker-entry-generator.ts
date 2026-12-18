/**
 * WorkerEntryGenerator — generates Cloudflare Worker entry point code
 *
 * Two modes:
 * 1. Server entry mode (default): wraps the user's existing server module with createHandler.
 *    The server module already has entities, db, and models wired — no re-creation needed.
 *
 * 2. Standalone mode (D1 override): imports entities and models individually, creates a fresh
 *    server with D1 database. Used when the build pipeline needs to swap sqlite for D1.
 *
 * The generated code:
 * - Uses createHandler() from `vertz/cloudflare` (or `@vertz/cloudflare`, see
 *   `frameworkImports`)
 * - Caches the app per-isolate (lazy init on first request)
 */

import { relative } from 'node:path';
import type { EntityIR } from '@vertz/compiler';

/**
 * Where the generated entry imports the framework from:
 * - `'vertz'` — the meta-package (`vertz/cloudflare`, `vertz/server`, `vertz/db`)
 * - `'@vertz'` — the scoped packages (`@vertz/cloudflare`, `@vertz/server`, `@vertz/db`)
 */
export type FrameworkImports = 'vertz' | '@vertz';

export interface WorkerEntryConfig {
  /** Path to the user's server entry file (e.g., 'src/server.ts') */
  serverEntry?: string;
  /** @default 'vertz' */
  frameworkImports?: FrameworkImports;
}

interface PackageJsonDeps {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/**
 * Pick the framework import style from the project's package.json: scoped `@vertz/*`
 * only when the project depends on `@vertz/*` packages but not on the `vertz` meta-package.
 */
export function detectFrameworkImports(pkg: PackageJsonDeps): FrameworkImports {
  const deps = { ...pkg.devDependencies, ...pkg.dependencies };
  if ('vertz' in deps) return 'vertz';
  return Object.keys(deps).some((name) => name.startsWith('@vertz/')) ? '@vertz' : 'vertz';
}

export class WorkerEntryGenerator {
  /** Output directory for the generated entry (used to compute relative imports) */
  private outputDir: string;

  constructor(
    private readonly entities: EntityIR[],
    outputDir: string = '.vertz/build/worker',
    private readonly config: WorkerEntryConfig = {},
  ) {
    this.outputDir = outputDir;
  }

  private frameworkModule(name: 'cloudflare' | 'server' | 'db'): string {
    return `${this.config.frameworkImports ?? 'vertz'}/${name}`;
  }

  generate(): string {
    if (this.config.serverEntry) {
      return this.generateServerEntryWrapper();
    }
    return this.generateStandalone();
  }

  /**
   * Server entry wrapper: imports the user's server module and wraps with createHandler.
   * Uses the config form so the default security headers apply and only paths under the
   * app's apiPrefix reach the app (everything else answers 404).
   */
  private generateServerEntryWrapper(): string {
    const serverImportPath = this.resolveImportPath(this.config.serverEntry!);

    return `import { createHandler } from '${this.frameworkModule('cloudflare')}';
import app from '${serverImportPath}';

export default createHandler({ app: () => app });
`;
  }

  /**
   * Standalone: imports entities and models individually, creates server with D1.
   * Uses model variable names and import sources from EntityIR.
   */
  private generateStandalone(): string {
    const imports = this.generateStandaloneImports();
    const modelEntries = this.generateModelEntries();
    const entityNames = this.entities.map((e) => this.entityVarName(e.name));

    return `${imports}

let cachedApp = null;
let cachedEnv = null;

function initApp(env) {
  const db = createDb({ models: { ${modelEntries} }, dialect: 'sqlite', d1: env.DB });
  return createServer({ entities: [${entityNames.join(', ')}], db });
}

export default createHandler({
  app: (env) => {
    if (!cachedApp || cachedEnv !== env) {
      cachedApp = initApp(env);
      cachedEnv = env;
    }
    return cachedApp;
  },
});
`;
  }

  private generateStandaloneImports(): string {
    const lines: string[] = [];

    lines.push(`import { createHandler } from '${this.frameworkModule('cloudflare')}';`);
    lines.push(`import { createServer } from '${this.frameworkModule('server')}';`);
    lines.push(`import { createDb } from '${this.frameworkModule('db')}';`);

    // Import models by their variable names from their source files
    const modelImports = new Map<string, Set<string>>();
    for (const entity of this.entities) {
      const source = entity.modelRef.importSource;
      if (!source) continue;
      const existing = modelImports.get(source) ?? new Set<string>();
      existing.add(entity.modelRef.variableName);
      modelImports.set(source, existing);
    }

    for (const [source, vars] of modelImports) {
      const importPath = this.resolveImportPath(source);
      lines.push(`import { ${[...vars].join(', ')} } from '${importPath}';`);
    }

    // Import entities by their export variable names from their source files
    // Convention: entity exported variable = entity name (camelCase of kebab-case name)
    const entityImports = new Map<string, Set<string>>();
    for (const entity of this.entities) {
      const existing = entityImports.get(entity.sourceFile) ?? new Set<string>();
      existing.add(this.entityVarName(entity.name));
      entityImports.set(entity.sourceFile, existing);
    }

    for (const [file, vars] of entityImports) {
      const importPath = this.resolveImportPath(file);
      lines.push(`import { ${[...vars].join(', ')} } from '${importPath}';`);
    }

    return lines.join('\n');
  }

  /**
   * Generate model entries for createDb({ models: { ... } }).
   * Maps entity name → model variable name.
   */
  private generateModelEntries(): string {
    return this.entities
      .map((e) => {
        const key = e.modelRef.tableName ?? e.name;
        const value = e.modelRef.variableName;
        return key === value ? key : `${key}: ${value}`;
      })
      .join(', ');
  }

  private resolveImportPath(sourceFile: string): string {
    // Strip .ts/.tsx extension for import
    const withoutExt = sourceFile.replace(/\.(ts|tsx)$/, '');
    // Compute relative path from output dir to source
    const rel = relative(this.outputDir, withoutExt);
    // Ensure it starts with ./ or ../
    return rel.startsWith('.') ? rel : `./${rel}`;
  }

  private entityVarName(entityName: string): string {
    // Convert kebab-case entity name to camelCase variable name
    // e.g., 'todo-item' → 'todoItem', 'todo' → 'todo'
    return entityName.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  }
}
