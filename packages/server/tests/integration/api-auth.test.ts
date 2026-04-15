/**
 * Integration tests — Auth endpoints (#60)
 * Tests: POST /api/auth/login, POST /api/auth/verify
 */
import { describe, it, expect, afterAll } from 'vitest';
import { getApp, closeApp, getAuthToken, parseBody } from './helpers.js';

afterAll(async () => {
  await closeApp();
});

describe('Auth API', () => {
  describe('POST /api/auth/login', () => {
    it('returns JWT token with valid access code', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { accessCode: process.env.ACCESS_CODE ?? 'testcode1234' },
      });

      expect(res.statusCode).toBe(200);
      const body = parseBody<{ token: string }>(res);
      expect(body.success).toBe(true);
      expect(body.data?.token).toBeDefined();
      expect(typeof body.data?.token).toBe('string');
      expect(body.data!.token.split('.')).toHaveLength(3); // JWT format
    });

    it('rejects invalid access code with 401', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { accessCode: 'wrong-code' },
      });

      expect(res.statusCode).toBe(401);
      const body = parseBody(res);
      expect(body.success).toBe(false);
      expect(body.error?.code).toBe('UNAUTHORIZED');
    });

    it('rejects missing access code with 400', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: {},
      });

      expect(res.statusCode).toBe(400);
      const body = parseBody(res);
      expect(body.success).toBe(false);
    });
  });

  describe('POST /api/auth/verify', () => {
    it('returns valid: true for valid JWT', async () => {
      const app = await getApp();
      const token = await getAuthToken();
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/verify',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(res.statusCode).toBe(200);
      const body = parseBody<{ valid: boolean }>(res);
      expect(body.success).toBe(true);
      expect(body.data?.valid).toBe(true);
    });

    it('rejects invalid JWT with 401', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/verify',
        headers: { authorization: 'Bearer invalid.token.here' },
      });

      expect(res.statusCode).toBe(401);
    });

    it('rejects missing authorization header with 401', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/verify',
      });

      expect(res.statusCode).toBe(401);
    });
  });

  describe('Protected route enforcement', () => {
    it('blocks unauthenticated access to protected endpoints', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'GET',
        url: '/api/agents',
      });

      expect(res.statusCode).toBe(401);
    });

    it('allows access to /api/system/health without auth', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'GET',
        url: '/api/system/health',
      });

      expect(res.statusCode).toBe(200);
    });
  });
});
