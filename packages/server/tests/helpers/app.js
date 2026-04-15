import { buildApp } from '../../src/app.js';
/**
 * Create a Fastify app instance for testing.
 * Uses Fastify's built-in inject() for HTTP testing (no Supertest needed).
 */
export async function createTestApp() {
    const app = await buildApp({ logger: false });
    return app;
}
//# sourceMappingURL=app.js.map