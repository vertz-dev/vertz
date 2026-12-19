/**
 * The project's `.env` files, as `vertz dev` gives them to the server process. The CLI
 * also applies them while it evaluates `vertz.config.ts` (dev schema sync, `vertz db *`),
 * so `url: process.env.DATABASE_URL` points at the database the app uses.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

/**
 * Which `.env` files a command reads:
 * - `development` (`vertz dev`, `vertz db migrate`, `push`, `reset`, `pull`): `.env`,
 *   `.env.development`, `.env.local`, `.env.development.local`.
 * - `base` (`vertz db deploy`, `status`, `baseline`, commands that usually target another
 *   database than the development one): `.env` and `.env.local` only.
 */
export type EnvFileSet = 'development' | 'base';

/**
 * Files read in order; later files override earlier ones, and the shell environment
 * overrides them all. Local (uncommitted) files override the shared ones.
 */
const ENV_FILES: Record<EnvFileSet, string[]> = {
  development: ['.env', '.env.development', '.env.local', '.env.development.local'],
  base: ['.env', '.env.local'],
};

/** Read the project's .env files (default: the development set). Missing files are skipped. */
export function loadDevEnv(
  projectRoot: string,
  files: EnvFileSet = 'development',
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const file of ENV_FILES[files]) {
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

/**
 * Run `fn` with the project's .env values in `process.env`, for the variables the shell
 * does not set (the shell wins, as for the server). They are removed again afterwards, so
 * an edited .env file is read fresh the next time.
 */
export async function withDevEnv<T>(
  projectRoot: string,
  fn: () => Promise<T>,
  files: EnvFileSet = 'development',
): Promise<T> {
  const added: string[] = [];
  for (const [key, value] of Object.entries(loadDevEnv(projectRoot, files))) {
    if (process.env[key] !== undefined) continue;
    process.env[key] = value;
    added.push(key);
  }
  try {
    return await fn();
  } finally {
    for (const key of added) delete process.env[key];
  }
}
