// Auth service (#26) — access code comparison + JWT generation
import type { FastifyInstance } from 'fastify';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { env } from '../lib/env.js';

export interface LoginResult {
  readonly token: string;
}

export function verifyAccessCode(accessCode: string): boolean {
  return accessCode === env.ACCESS_CODE;
}

export function generateToken(app: FastifyInstance): string {
  // JWT payload: { iat, exp } only — single user system
  return app.jwt.sign({}, { expiresIn: '24h' });
}

export function login(app: FastifyInstance, accessCode: string): LoginResult {
  if (!verifyAccessCode(accessCode)) {
    throw new AppError(ERROR_CODES.UNAUTHORIZED, 'Invalid access code', 401);
  }
  return { token: generateToken(app) };
}
