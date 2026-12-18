import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  apiDevelopmentRuleTemplate,
  claudeMdTemplate,
  dbTemplate,
  envExampleTemplate,
  envModuleTemplate,
  envTemplate,
  gitignoreTemplate,
  mainTemplate,
  packageJsonTemplate,
  schemaTemplate,
  serverTemplate,
  tasksEntityTemplate,
  tsconfigTemplate,
  vertzConfigTemplate,
} from './templates/index.js';
import type { ScaffoldOptions } from './types.js';

/**
 * Error thrown when the project directory already exists
 */
export class DirectoryExistsError extends Error {
  constructor(projectName: string) {
    super(`Directory "${projectName}" already exists`);
    this.name = 'DirectoryExistsError';
  }
}

/**
 * Scaffolds a new Vertz project
 * @param parentDir - Parent directory where the project will be created
 * @param options - Scaffold options
 */
export async function scaffold(parentDir: string, options: ScaffoldOptions): Promise<void> {
  const { projectName } = options;
  const projectDir = path.join(parentDir, projectName);

  // Check if directory already exists
  try {
    await fs.access(projectDir);
    throw new DirectoryExistsError(projectName);
  } catch (err) {
    if (err instanceof DirectoryExistsError) {
      throw err;
    }
    // Directory doesn't exist, which is what we want
  }

  await scaffoldApi(projectDir, projectName);
}

/**
 * Scaffolds the API starter — schema, db, one entity, and a default-exported server
 */
async function scaffoldApi(projectDir: string, projectName: string): Promise<void> {
  const srcDir = path.join(projectDir, 'src');
  const entitiesDir = path.join(srcDir, 'entities');
  const claudeRulesDir = path.join(projectDir, '.claude', 'rules');

  await Promise.all([
    fs.mkdir(entitiesDir, { recursive: true }),
    fs.mkdir(claudeRulesDir, { recursive: true }),
  ]);

  await Promise.all([
    // Config files
    writeFile(projectDir, 'package.json', packageJsonTemplate(projectName)),
    writeFile(projectDir, 'tsconfig.json', tsconfigTemplate()),
    writeFile(projectDir, 'vertz.config.ts', vertzConfigTemplate()),
    writeFile(projectDir, '.env', envTemplate()),
    writeFile(projectDir, '.env.example', envExampleTemplate()),
    writeFile(projectDir, '.gitignore', gitignoreTemplate()),

    // Source files
    writeFile(srcDir, 'server.ts', serverTemplate()),
    writeFile(srcDir, 'main.ts', mainTemplate()),
    writeFile(srcDir, 'env.ts', envModuleTemplate()),
    writeFile(srcDir, 'schema.ts', schemaTemplate()),
    writeFile(srcDir, 'db.ts', dbTemplate()),
    writeFile(entitiesDir, 'tasks.entity.ts', tasksEntityTemplate()),

    // LLM rules
    writeFile(projectDir, 'CLAUDE.md', claudeMdTemplate(projectName)),
    writeFile(claudeRulesDir, 'api-development.md', apiDevelopmentRuleTemplate()),
  ]);
}

/**
 * Helper to write a file with consistent formatting
 */
async function writeFile(dir: string, filename: string, content: string): Promise<void> {
  const filePath = path.join(dir, filename);
  await fs.writeFile(filePath, content, 'utf-8');
}
