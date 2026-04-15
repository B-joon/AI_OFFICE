/**
 * Integration test helpers.
 * Provides Fastify app creation, JWT auth, and cleanup utilities.
 */
import { buildApp } from '../../src/app.js';
import { db } from '../../src/db/index.js';
import { teams } from '../../src/db/schema.js';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { randomUUID } from 'node:crypto';

let app: FastifyInstance | null = null;
let authToken: string = '';

/**
 * Get or create a Fastify app instance for integration testing.
 * Rate limiting is disabled to avoid flaky tests.
 */
export async function getApp(): Promise<FastifyInstance> {
  if (!app) {
    app = await buildApp({ logger: false, skipRateLimit: true });
    await app.ready();
  }
  return app;
}

/**
 * Close the Fastify app instance. Call in afterAll.
 */
export async function closeApp(): Promise<void> {
  if (app) {
    await app.close();
    app = null;
    authToken = '';
  }
}

/**
 * Login and get a JWT token. Cached per test suite.
 */
export async function getAuthToken(): Promise<string> {
  if (!authToken) {
    const a = await getApp();
    const res = await a.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { accessCode: process.env.ACCESS_CODE ?? 'testcode1234' },
    });
    const body = JSON.parse(res.body);
    if (!body.success) {
      throw new Error(`Login failed: ${JSON.stringify(body.error)}`);
    }
    authToken = body.data.token;
  }
  return authToken;
}

/**
 * Make an authenticated inject request.
 */
export async function authInject(opts: InjectOptions): Promise<ReturnType<FastifyInstance['inject']>> {
  const a = await getApp();
  const token = await getAuthToken();
  return a.inject({
    ...opts,
    headers: {
      ...opts.headers,
      authorization: `Bearer ${token}`,
    },
  });
}

/**
 * Parse JSON response body with type safety.
 */
export function parseBody<T = unknown>(res: { body: string }): {
  success: boolean;
  data: T | null;
  error: { code: string; message: string; details?: unknown } | null;
  meta: Record<string, unknown> | null;
} {
  return JSON.parse(res.body);
}

/**
 * Create a team for a project (required for planning → active transition).
 */
export async function createTeamForProject(projectId: string): Promise<string> {
  const teamId = randomUUID();
  await db.insert(teams).values({
    id: teamId,
    name: `TestTeam-${teamId.slice(0, 8)}`,
    projectId,
    status: 'active',
    successionDepth: 0,
  });
  return teamId;
}
