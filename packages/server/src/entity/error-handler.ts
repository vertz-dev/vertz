import { ValidationException, VertzException } from '@vertz/core';
import { EntityError, isEntityValidationError } from '@vertz/errors';

// ---------------------------------------------------------------------------
// Status code ↔ EDA error code mapping
// ---------------------------------------------------------------------------

const ERROR_CODE_TO_STATUS: Record<string, number> = {
  BadRequest: 400,
  Unauthorized: 401,
  Forbidden: 403,
  NotFound: 404,
  MethodNotAllowed: 405,
  Conflict: 409,
  ValidationError: 422,
  InternalError: 500,
  ServiceUnavailable: 503,
};

const STATUS_TO_ERROR_CODE: Record<number, string> = {
  400: 'BadRequest',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'NotFound',
  405: 'MethodNotAllowed',
  409: 'Conflict',
  422: 'ValidationError',
  500: 'InternalError',
  503: 'ServiceUnavailable',
};

// ---------------------------------------------------------------------------
// Error result shape
// ---------------------------------------------------------------------------

export interface EntityErrorResult {
  status: number;
  body: {
    error: {
      code: string;
      message: string;
      details?: unknown;
      /** Stack trace of the original error. Only populated when `devMode` is enabled. */
      stack?: string;
    };
  };
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface ErrorHandlerOptions {
  /** When true, include actual error message and stack trace for unknown errors. */
  devMode?: boolean;
}

// ---------------------------------------------------------------------------
// Error handler
// ---------------------------------------------------------------------------

/**
 * Maps an error to a consistent EDA error response.
 * VertzExceptions are mapped to their status code + a readable error code.
 * EntityErrors from @vertz/errors are mapped by their error code.
 * Unknown errors produce a generic 500 response that never leaks internals.
 */
export function entityErrorHandler(
  error: unknown,
  options?: ErrorHandlerOptions,
): EntityErrorResult {
  // Handle EntityError from @vertz/errors (returned by CRUD Result)
  if (error instanceof EntityError) {
    const status = ERROR_CODE_TO_STATUS[error.code] ?? 500;

    // Only include structured details for validation errors (safe, structured errors).
    const details = isEntityValidationError(error) ? error.errors : undefined;

    return {
      status,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(details !== undefined && { details }),
        },
      },
    };
  }

  // Handle VertzException from @vertz/core (thrown by other code)
  if (error instanceof VertzException) {
    const code = STATUS_TO_ERROR_CODE[error.statusCode] ?? 'InternalError';

    // Only include structured details for ValidationException (safe, structured errors).
    // Generic VertzException.details is NOT included to prevent leaking hidden fields
    // or internal state through error responses (SEC-1).
    const details = error instanceof ValidationException ? error.errors : undefined;

    return {
      status: error.statusCode,
      body: {
        error: {
          code,
          message: error.message,
          ...(details !== undefined && { details }),
        },
      },
    };
  }

  // Unknown error: log the real cause — the response below never leaks it outside devMode.
  logUnexpectedError(error);

  if (options?.devMode && error instanceof Error) {
    return {
      status: 500,
      body: {
        error: {
          code: 'InternalError',
          message: error.message,
          ...(error.stack && { stack: error.stack }),
        },
      },
    };
  }

  if (options?.devMode) {
    return {
      status: 500,
      body: {
        error: {
          code: 'InternalError',
          message: messageOf(error) ?? 'An unexpected error occurred (non-Error value thrown)',
        },
      },
    };
  }

  return {
    status: 500,
    body: {
      error: { code: 'InternalError', message: 'An unexpected error occurred' },
    },
  };
}

/** Message of a non-Error value shaped like `{ message: string }` (e.g. a DbError result). */
function messageOf(value: unknown): string | undefined {
  if (typeof value === 'object' && value !== null && 'message' in value) {
    const { message } = value as { message: unknown };
    if (typeof message === 'string') return message;
  }
  return undefined;
}

/**
 * Describe an unexpected error for the server log. Errors are logged as-is (with stack);
 * `{ code, message }` values (e.g. DbError results) as `code: message`; anything else
 * as its string form.
 */
function logUnexpectedError(error: unknown): void {
  if (error instanceof Error) {
    console.error('[vertz] Unexpected error:', error);
    return;
  }
  const message = messageOf(error);
  if (message !== undefined) {
    const code = (error as { code?: unknown }).code;
    console.error(
      `[vertz] Unexpected error (non-Error value): ${typeof code === 'string' ? `${code}: ` : ''}${message}`,
    );
    return;
  }
  console.error('[vertz] Unexpected error (non-Error value):', error);
}
