import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Vertz builds and serves APIs only. */
export type AppType = 'api-only';

export interface DetectedApp {
  type: AppType;
  /** Absolute path to the server entry (src/server.ts or src/api/server.ts) */
  serverEntry: string;
  /** The project root directory */
  projectRoot: string;
}

const SERVER_EXTENSIONS = ['.ts', '.js'] as const;

/** Entry files of the removed UI framework. Their presence is reported as an error. */
const UI_ENTRIES = [
  'app.tsx',
  'entry-server.ts',
  'entry-server.tsx',
  'entry-client.ts',
  'entry-client.tsx',
] as const;

function findFile(dir: string, base: string, extensions: readonly string[]): string | undefined {
  for (const ext of extensions) {
    const filePath = join(dir, `${base}${ext}`);
    if (existsSync(filePath)) return filePath;
  }
  return undefined;
}

/**
 * Detect the app entry by inspecting conventional file locations in src/.
 *
 * Throws when no server entry exists or when the project still has UI entries.
 */
export function detectAppType(projectRoot: string): DetectedApp {
  const srcDir = join(projectRoot, 'src');

  const uiEntry = UI_ENTRIES.map((file) => join(srcDir, file)).find((path) => existsSync(path));
  if (uiEntry) {
    throw new Error(
      `UI apps are no longer supported (found ${relative(projectRoot, uiEntry)}).\n` +
        'Vertz builds and serves APIs only. Remove the UI entry files to build the API.',
    );
  }

  const serverEntry =
    findFile(srcDir, 'server', SERVER_EXTENSIONS) ??
    findFile(join(srcDir, 'api'), 'server', SERVER_EXTENSIONS);

  if (!serverEntry) {
    // src/app.* is not a server entry: the vtz dev server (`vertz dev`) still treats it as a
    // UI entry until the runtime is removed (AX pivot Phase 4).
    const appEntry = findFile(srcDir, 'app', SERVER_EXTENSIONS);
    const hint = appEntry ? `\nRename ${relative(projectRoot, appEntry)} to src/server.ts.` : '';
    throw new Error(
      `No app entry found in ${srcDir}.\n` +
        'Expected src/server.ts (default-exports createServer()) or src/api/server.ts.' +
        hint,
    );
  }

  return { type: 'api-only', serverEntry, projectRoot };
}
