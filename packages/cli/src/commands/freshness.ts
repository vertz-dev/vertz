/**
 * Build Freshness Detection
 *
 * Determines whether a production build is up-to-date by comparing
 * source file mtimes against build output markers.
 */

import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface FreshnessCheckResult {
  fresh: boolean;
  reason: string;
}

export interface FreshnessOptions {
  /** Override for file mtime resolution. Used for testing. */
  getFileMtimeMs?: (filePath: string) => number | undefined;
}

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.css', '.html']);

/**
 * Check whether the production build is fresh (newer than all source files).
 */
export function isBuildFresh(
  projectRoot: string,
  options?: FreshnessOptions,
): FreshnessCheckResult {
  const getMtime = options?.getFileMtimeMs ?? defaultGetFileMtimeMs;

  const markerMtime = getMtime(join(projectRoot, '.vertz', 'build', 'index.js'));
  if (markerMtime === undefined) {
    return { fresh: false, reason: '.vertz/build/index.js is missing' };
  }

  const maxSourceMtime = getMaxSourceMtime(projectRoot, getMtime);
  if (maxSourceMtime === undefined) {
    // No source files found — can't determine freshness, assume stale
    return { fresh: false, reason: 'no source files found' };
  }

  if (maxSourceMtime > markerMtime) {
    return { fresh: false, reason: 'source files have changes newer than build' };
  }

  return { fresh: true, reason: 'build is up to date' };
}

type GetMtime = (filePath: string) => number | undefined;

function defaultGetFileMtimeMs(filePath: string): number | undefined {
  if (!existsSync(filePath)) return undefined;
  return statSync(filePath).mtimeMs;
}

/**
 * Get the maximum mtime across all source files and config files.
 * Scans src/ for files with source extensions, plus vertz.config.ts and package.json.
 */
function getMaxSourceMtime(projectRoot: string, getMtime: GetMtime): number | undefined {
  let maxMtime: number | undefined;

  function updateMax(mtime: number | undefined): void {
    if (mtime !== undefined && (maxMtime === undefined || mtime > maxMtime)) {
      maxMtime = mtime;
    }
  }

  // Scan src/ directory recursively
  const srcDir = join(projectRoot, 'src');
  if (existsSync(srcDir)) {
    walkDir(srcDir, (filePath) => {
      const ext = getExtension(filePath);
      if (!SOURCE_EXTENSIONS.has(ext)) return;
      updateMax(getMtime(filePath));
    });
  }

  // Check config files
  const configFiles = ['vertz.config.ts', 'package.json'];
  for (const configFile of configFiles) {
    const filePath = join(projectRoot, configFile);
    const mtime = getMtime(filePath);
    if (mtime !== undefined && (maxMtime === undefined || mtime > maxMtime)) {
      maxMtime = mtime;
    }
  }

  return maxMtime;
}

/**
 * Recursively walk a directory, calling `callback` for each file.
 * Skips symlinks and silently ignores unreadable entries.
 */
function walkDir(dir: string, callback: (filePath: string) => void): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    const fullPath = join(dir, entry);
    try {
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        walkDir(fullPath, callback);
      } else {
        callback(fullPath);
      }
    } catch {
      // Skip unreadable entries
    }
  }
}

/**
 * Get the file extension (lowercase, with dot).
 */
function getExtension(filename: string): string {
  const dotIndex = filename.lastIndexOf('.');
  if (dotIndex === -1) return '';
  return filename.slice(dotIndex).toLowerCase();
}
