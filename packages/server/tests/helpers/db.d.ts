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
import postgres from 'postgres';
import * as schema from '../../src/db/schema.js';
export type TestDb = ReturnType<typeof createDrizzle>;
declare function createDrizzle(client: ReturnType<typeof postgres>): import("drizzle-orm/postgres-js").PostgresJsDatabase<typeof schema> & {
    $client: postgres.Sql<{}>;
};
type TransactionFn = Parameters<TestDb['transaction']>[0];
export type TestTransaction = Parameters<TransactionFn>[0];
/**
 * Get or create a test-specific Drizzle DB instance.
 * Uses DATABASE_URL env var (set via vitest.config.ts env option).
 */
export declare function getTestDb(): TestDb;
/**
 * Close the test DB connection pool. Call in globalTeardown or afterAll.
 */
export declare function closeTestDb(): Promise<void>;
/**
 * Run a test callback inside a transaction, then rollback.
 * Provides full test isolation — no data persists between tests.
 *
 * The `tx` parameter has the same Drizzle API as `db` (select, insert, etc).
 */
export declare function withTestTransaction<T>(fn: (tx: TestTransaction) => Promise<T>): Promise<T>;
export {};
//# sourceMappingURL=db.d.ts.map