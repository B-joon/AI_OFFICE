/**
 * Vitest setup file for server tests.
 * Runs before each test file in the server project.
 *
 * - Resets fixture counter for deterministic IDs
 * - Closes test DB connection after all tests
 */
import { afterAll, beforeEach } from 'vitest';
import { closeTestDb } from './helpers/db.js';
import { resetFixtureCounter } from './helpers/fixtures.js';
beforeEach(() => {
    resetFixtureCounter();
});
afterAll(async () => {
    await closeTestDb();
});
//# sourceMappingURL=setup.js.map