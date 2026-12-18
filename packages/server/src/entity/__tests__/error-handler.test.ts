import { afterEach, beforeEach, describe, expect, it, spyOn } from '@vertz/test';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  ValidationException,
  VertzException,
} from '@vertz/core';
import { entityErrorHandler } from '../error-handler';

describe('entityErrorHandler', () => {
  it('maps ForbiddenException to 403 with Forbidden code', () => {
    const result = entityErrorHandler(new ForbiddenException('Access denied'));

    expect(result.status).toBe(403);
    expect(result.body).toEqual({
      error: { code: 'Forbidden', message: 'Access denied' },
    });
  });

  it('maps NotFoundException to 404 with NotFound code', () => {
    const result = entityErrorHandler(new NotFoundException('User not found'));

    expect(result.status).toBe(404);
    expect(result.body).toEqual({
      error: { code: 'NotFound', message: 'User not found' },
    });
  });

  it('maps BadRequestException to 400 with BadRequest code', () => {
    const result = entityErrorHandler(new BadRequestException('Invalid input'));

    expect(result.status).toBe(400);
    expect(result.body).toEqual({
      error: { code: 'BadRequest', message: 'Invalid input' },
    });
  });

  it('maps UnauthorizedException to 401 with Unauthorized code', () => {
    const result = entityErrorHandler(new UnauthorizedException('No token'));

    expect(result.status).toBe(401);
    expect(result.body).toEqual({
      error: { code: 'Unauthorized', message: 'No token' },
    });
  });

  it('maps ConflictException to 409 with Conflict code', () => {
    const result = entityErrorHandler(new ConflictException('Duplicate entry'));

    expect(result.status).toBe(409);
    expect(result.body).toEqual({
      error: { code: 'Conflict', message: 'Duplicate entry' },
    });
  });

  it('maps ValidationException to 422 with ValidationError code and details', () => {
    const errors = [{ path: 'email', message: 'Invalid email' }];
    const result = entityErrorHandler(new ValidationException(errors));

    expect(result.status).toBe(422);
    expect(result.body).toEqual({
      error: {
        code: 'ValidationError',
        message: 'Validation failed',
        details: errors,
      },
    });
  });

  it('does NOT include details from generic VertzException (prevents data leakage)', () => {
    const result = entityErrorHandler(
      new BadRequestException('Bad field', { field: 'email', passwordHash: 'secret' }),
    );

    expect(result.status).toBe(400);
    // Details are stripped to prevent leaking hidden fields or internal state
    expect(result.body.error.details).toBeUndefined();
  });

  it('maps unknown errors to 500 InternalError without leaking details', () => {
    const result = entityErrorHandler(new Error('DB connection failed: password=secret123'));

    expect(result.status).toBe(500);
    expect(result.body).toEqual({
      error: { code: 'InternalError', message: 'An unexpected error occurred' },
    });
  });

  it('handles non-Error throws gracefully', () => {
    const result = entityErrorHandler('string error');

    expect(result.status).toBe(500);
    expect(result.body.error.code).toBe('InternalError');
  });

  // ---------------------------------------------------------------------------
  // devMode: true — expose real error details for unknown errors
  // ---------------------------------------------------------------------------

  describe('devMode: true', () => {
    it('includes real error message for unknown Error', () => {
      const result = entityErrorHandler(new Error('pg: connection refused'), {
        devMode: true,
      });

      expect(result.status).toBe(500);
      expect(result.body.error.code).toBe('InternalError');
      expect(result.body.error.message).toBe('pg: connection refused');
    });

    it('includes stack trace for unknown Error', () => {
      const result = entityErrorHandler(new Error('pg: connection refused'), {
        devMode: true,
      });

      expect(result.body.error.stack).toBeDefined();
      expect(result.body.error.stack).toContain('Error: pg: connection refused');
    });

    it('returns descriptive message for non-Error thrown value', () => {
      const result = entityErrorHandler('boom', { devMode: true });

      expect(result.status).toBe(500);
      expect(result.body.error.code).toBe('InternalError');
      expect(result.body.error.message).toBe(
        'An unexpected error occurred (non-Error value thrown)',
      );
      expect(result.body.error.stack).toBeUndefined();
    });

    it('does not change VertzException behavior', () => {
      const result = entityErrorHandler(new NotFoundException('User not found'), { devMode: true });

      expect(result.status).toBe(404);
      expect(result.body.error.code).toBe('NotFound');
      expect(result.body.error.message).toBe('User not found');
      expect(result.body.error.stack).toBeUndefined();
    });

    it('does not change ValidationException behavior', () => {
      const errors = [{ path: 'email', message: 'Invalid email' }];
      const result = entityErrorHandler(new ValidationException(errors), {
        devMode: true,
      });

      expect(result.status).toBe(422);
      expect(result.body.error.code).toBe('ValidationError');
      expect(result.body.error.details).toEqual(errors);
      expect(result.body.error.stack).toBeUndefined();
    });
  });
  // ---------------------------------------------------------------------------
  // Logging — unknown errors are logged with their real cause
  // ---------------------------------------------------------------------------

  describe('Feature: unknown errors are logged with their real cause', () => {
    let errorSpy: ReturnType<typeof spyOn>;

    beforeEach(() => {
      errorSpy = spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      errorSpy.mockRestore();
    });

    function loggedText(): string {
      return (errorSpy.mock.calls as unknown[][])
        .flat()
        .map((arg) => (arg instanceof Error ? `${arg.message}\n${arg.stack}` : String(arg)))
        .join(' ');
    }

    describe('Given a non-Error value with a message (e.g. a DbError result)', () => {
      const dbError = { code: 'QUERY_ERROR', message: 'Failed to initialize SQLite database' };

      it('then logs the code and message', () => {
        entityErrorHandler(dbError);

        expect(loggedText()).toContain('QUERY_ERROR: Failed to initialize SQLite database');
      });

      it('then keeps the HTTP response generic outside devMode', () => {
        const result = entityErrorHandler(dbError);

        expect(result.body).toEqual({
          error: { code: 'InternalError', message: 'An unexpected error occurred' },
        });
      });

      it('then returns the message in devMode', () => {
        const result = entityErrorHandler(dbError, { devMode: true });

        expect(result.status).toBe(500);
        expect(result.body.error.message).toBe('Failed to initialize SQLite database');
      });
    });

    describe('Given a { code, message } value with a driver cause and the failing SQL', () => {
      it('then logs the cause and the SQL too', () => {
        const cause = new Error('SQLITE_ERROR: no such table: tasks');
        entityErrorHandler({
          code: 'QUERY_ERROR',
          message: 'Query failed',
          sql: 'select * from tasks',
          cause,
        });

        expect(loggedText()).toContain('QUERY_ERROR: Query failed');
        expect(loggedText()).toContain('sql: select * from tasks');
        expect(loggedText()).toContain('SQLITE_ERROR: no such table: tasks');
        expect(errorSpy.mock.calls.flat()).toContain(cause);
      });
    });

    describe('Given an unknown Error', () => {
      it('then logs the error', () => {
        entityErrorHandler(new Error('pg: connection refused'));

        expect(loggedText()).toContain('pg: connection refused');
      });
    });

    describe('Given a thrown string', () => {
      it('then logs the string', () => {
        entityErrorHandler('boom');

        expect(loggedText()).toContain('boom');
      });
    });

    describe('Given a VertzException or EntityError', () => {
      it('then does not log (it is an expected HTTP error)', () => {
        entityErrorHandler(new NotFoundException('User not found'));

        expect(errorSpy).not.toHaveBeenCalled();
      });
    });
  });
});
