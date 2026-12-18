/**
 * Log an unexpected (non-HTTP) error with its real cause.
 *
 * - `Error` values are logged as-is, so the stack is printed.
 * - `{ code, message }` values (e.g. DbError results) are logged as `code: message`, plus
 *   the failing `sql` and the original driver `cause` when present.
 * - Anything else is logged as its string form.
 *
 * Callers answer the client with a generic 500; this is the only place the cause shows up.
 */
export function logUnexpectedError(error: unknown): void {
  if (error instanceof Error) {
    console.error('[vertz] Unexpected error:', error);
    return;
  }

  if (typeof error === 'object' && error !== null && 'message' in error) {
    const { code, message, sql, cause } = error as {
      code?: unknown;
      message: unknown;
      sql?: unknown;
      cause?: unknown;
    };
    if (typeof message === 'string') {
      let text = `[vertz] Unexpected error (non-Error value): ${typeof code === 'string' ? `${code}: ` : ''}${message}`;
      if (typeof sql === 'string') text += `\n  sql: ${sql}`;
      if (cause !== undefined) {
        console.error(`${text}\n  cause:`, cause);
      } else {
        console.error(text);
      }
      return;
    }
  }

  console.error('[vertz] Unexpected error (non-Error value):', error);
}
