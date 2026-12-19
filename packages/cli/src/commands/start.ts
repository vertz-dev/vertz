/**
 * Vertz Start Command - Production Server
 *
 * Starts the production API server after `vertz build`: imports
 * `.vertz/build/index.js` and serves its default export (`requestHandler`, else
 * `handler`) through the `@vertz/core` Node adapter, which streams bodies and keeps
 * every `Set-Cookie` header.
 */

import { err, ok, type Result } from '@vertz/errors';
import { detectAppType } from '../dev-server/app-detector';
import { findProjectRoot } from '../utils/paths';
import { serveApiOnly, setupGracefulShutdown, validateBuildOutputs } from './serve-shared';

export interface StartCommandOptions {
  port?: number;
  host?: string;
  verbose?: boolean;
}

/**
 * Start the production server.
 */
export async function startAction(options: StartCommandOptions = {}): Promise<Result<void, Error>> {
  const { port = Number(process.env.PORT) || 3000, host = '0.0.0.0', verbose = false } = options;

  // Find project root
  const projectRoot = findProjectRoot(process.cwd());
  if (!projectRoot) {
    return err(new Error('Could not find project root. Are you in a Vertz project?'));
  }

  // Detect the server entry (rejects projects with UI entries)
  let detected: ReturnType<typeof detectAppType>;
  try {
    detected = detectAppType(projectRoot);
  } catch (error) {
    return err(new Error(error instanceof Error ? error.message : String(error)));
  }

  if (verbose) {
    console.log(`Server entry: ${detected.serverEntry}`);
  }

  const validation = validateBuildOutputs(projectRoot);
  if (!validation.ok) {
    return validation;
  }

  const result = await serveApiOnly({ projectRoot, port, host, verbose });
  if (!result.ok) {
    return result;
  }

  const { server, url } = result.data;
  console.log(`Vertz API server running at ${url}`);

  setupGracefulShutdown(server);
  return ok(undefined);
}
