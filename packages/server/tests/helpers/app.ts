import { buildApp } from '../../src/app.js';
import type { FastifyInstance } from 'fastify';

/**
 * Create a Fastify app instance for testing.
 * Uses Fastify's built-in inject() for HTTP testing (no Supertest needed).
 */
export async function createTestApp(): Promise<FastifyInstance> {
  const app = await buildApp({ logger: false });
  return app;
}
