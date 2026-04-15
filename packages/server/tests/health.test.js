import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestApp } from './helpers/index.js';
describe('GET /api/health', () => {
    let app;
    beforeAll(async () => {
        app = await createTestApp();
    });
    afterAll(async () => {
        await app.close();
    });
    it('returns status ok', async () => {
        const res = await app.inject({
            method: 'GET',
            url: '/api/health',
        });
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.status).toBe('ok');
        expect(body.timestamp).toBeDefined();
    });
    it('returns valid ISO timestamp', async () => {
        const res = await app.inject({
            method: 'GET',
            url: '/api/health',
        });
        const body = res.json();
        const date = new Date(body.timestamp);
        expect(date.toISOString()).toBe(body.timestamp);
    });
});
//# sourceMappingURL=health.test.js.map