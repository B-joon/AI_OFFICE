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

export type TestDb = ReturnType<typeof createDrizzle>;

type CreateDrizzle = typeof createDrizzle;
function createDrizzle(client: ReturnType<typeof postgres>) {
  return drizzle(client, { schema });
}

// Extract the transaction type from Drizzle's db.transaction callback
type TransactionFn = Parameters<TestDb['transaction']>[0];
export type TestTransaction = Parameters<TransactionFn>[0];

let testClient: ReturnType<typeof postgres> | null = null;
let testDb: TestDb | null = null;

/**
 * Get or create a test-specific Drizzle DB instance.
 * Uses DATABASE_URL env var (set via vitest.config.ts env option).
 */
export function getTestDb(): TestDb {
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
export async function closeTestDb(): Promise<void> {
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
export async function withTestTransaction<T>(
  fn: (tx: TestTransaction) => Promise<T>,
): Promise<T> {
  const db = getTestDb();
  let result: T | undefined;

  try {
    await db.transaction(async (tx) => {
      result = await fn(tx);
      tx.rollback();
    });
  } catch {
    // tx.rollback() throws TransactionRollbackError — expected behavior
  }

  return result as T;
}
