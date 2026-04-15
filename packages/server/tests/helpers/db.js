/**
 * DB test helper — transaction rollback pattern.
 *
 * Creates a test-specific Drizzle instance (bypasses app env.ts import)
 * and wraps each test in a transaction that rolls back for isolation.
 *
 * Usage:
 *   const db = getTestDb();
 *   await withTestTransaction(async (tx) => {
 *     await tx.insert(agents).values(buildAgent());
 *     const rows = await tx.select().from(agents);
 *     expect(rows).toHaveLength(1);
 *   });
 *   // all inserts rolled back automatically
 */
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../../src/db/schema.js';
function createDrizzle(client) {
    return drizzle(client, { schema });
}
let testClient = null;
let testDb = null;
/**
 * Get or create a test-specific Drizzle DB instance.
 * Uses DATABASE_URL env var (set via vitest.config.ts env option).
 */
export function getTestDb() {
    if (!testDb) {
        const url = process.env.DATABASE_URL;
        if (!url) {
            throw new Error('DATABASE_URL not set. Configure it in vitest.config.ts env or .env.test');
        }
        testClient = postgres(url, { max: 5, idle_timeout: 10 });
        testDb = createDrizzle(testClient);
    }
    return testDb;
}
/**
 * Close the test DB connection pool. Call in globalTeardown or afterAll.
 */
export async function closeTestDb() {
    if (testClient) {
        await testClient.end();
        testClient = null;
        testDb = null;
    }
}
/**
 * Run a test callback inside a transaction, then rollback.
 * Provides full test isolation — no data persists between tests.
 *
 * The `tx` parameter has the same Drizzle API as `db` (select, insert, etc).
 */
export async function withTestTransaction(fn) {
    const db = getTestDb();
    let result;
    try {
        await db.transaction(async (tx) => {
            result = await fn(tx);
            tx.rollback();
        });
    }
    catch {
        // tx.rollback() throws TransactionRollbackError — expected behavior
    }
    return result;
}
//# sourceMappingURL=db.js.map