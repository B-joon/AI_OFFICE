// Response format + error handler plugin (#27)
import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyError } from 'fastify';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { ZodError } from 'zod';

// Standard API response types
export interface ApiSuccess<T> {
  readonly success: true;
  readonly data: T;
  readonly error: null;
  readonly meta: Record<string, unknown> | null;
}

export interface ApiError {
  readonly success: false;
  readonly data: null;
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
  };
  readonly meta: null;
}

export function successResponse<T>(data: T, meta?: Record<string, unknown>): ApiSuccess<T> {
  return {
    success: true,
    data,
    error: null,
    meta: meta ?? null,
  };
}

export function errorResponse(code: string, message: string, details?: unknown): ApiError {
  return {
    success: false,
    data: null,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
    meta: null,
  };
}

async function responsePlugin(app: FastifyInstance): Promise<void> {
  app.setErrorHandler((error: FastifyError & { validation?: unknown[] }, _request, reply) => {
    // Zod validation error
    if (error instanceof ZodError) {
      return reply.status(400).send(
        errorResponse(ERROR_CODES.VALIDATION_ERROR, 'Validation failed', {
          issues: error.issues,
        }),
      );
    }

    // AppError (custom application error)
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send(
        errorResponse(error.code, error.message, error.details),
      );
    }

    // @fastify/jwt unauthorized
    if (error.statusCode === 401 || error.code === 'FST_JWT_NO_AUTHORIZATION_IN_HEADER') {
      return reply.status(401).send(
        errorResponse(ERROR_CODES.UNAUTHORIZED, 'Unauthorized'),
      );
    }

    // @fastify/rate-limit 429
    if (error.statusCode === 429) {
      return reply.status(429).send(
        errorResponse(ERROR_CODES.RATE_LIMITED, 'Too many requests'),
      );
    }

    // Fastify validation error (schema-based)
    if (error.validation) {
      return reply.status(400).send(
        errorResponse(ERROR_CODES.VALIDATION_ERROR, 'Validation failed', {
          issues: error.validation,
        }),
      );
    }

    // Unclassified error → 500 (no stack trace)
    app.log.error(error, 'Unhandled error');
    return reply.status(500).send(
      errorResponse(ERROR_CODES.INTERNAL_ERROR, 'Internal server error'),
    );
  });
}

export default fp(responsePlugin, { name: 'response' });
