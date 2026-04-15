/**
 * Unit tests for Project Lifecycle (#44)
 * Tests: project state transition matrix, guard validation
 */
import { describe, it, expect, vi } from 'vitest';

// Mock modules that trigger env validation / DB connection
vi.mock('../../src/db/index.js', () => ({ db: {} }));
vi.mock('../../src/db/schema.js', () => ({
  projects: {}, tasks: {}, agents: {}, teams: {}, taskEvents: {},
}));
vi.mock('../../src/ws/event-emitter.js', () => ({
  broadcastEvent: vi.fn(),
}));
vi.mock('drizzle-orm', () => ({
  eq: vi.fn(), sql: vi.fn(), and: vi.fn(), inArray: vi.fn(),
}));

import { validateProjectTransition } from '../../src/services/project-lifecycle.js';
import { AppError } from '../../src/lib/errors.js';

describe('ProjectLifecycle', () => {
  describe('validateProjectTransition', () => {
    // ─── Allowed transitions ────────────────────────────────
    const ALLOWED: ReadonlyArray<[string, string]> = [
      ['planning', 'active'],
      ['planning', 'completed'],
      ['active', 'paused'],
      ['active', 'completed'],
      ['paused', 'active'],
      ['paused', 'completed'],
      ['completed', 'active'], // reactivation
    ];

    it.each(ALLOWED)('allows %s → %s', (from, to) => {
      expect(() => validateProjectTransition(from, to)).not.toThrow();
    });

    // ─── Forbidden transitions ──────────────────────────────
    const FORBIDDEN: ReadonlyArray<[string, string]> = [
      ['planning', 'paused'],
      ['active', 'planning'],
      ['paused', 'planning'],
      ['completed', 'planning'],
      ['completed', 'paused'],
      ['completed', 'completed'], // self
      ['planning', 'planning'],   // self
    ];

    it.each(FORBIDDEN)('rejects %s → %s with PROJECT_STATE_INVALID', (from, to) => {
      expect(() => validateProjectTransition(from, to)).toThrow(AppError);
      try {
        validateProjectTransition(from, to);
      } catch (err) {
        expect((err as AppError).code).toBe('PROJECT_STATE_INVALID');
        expect((err as AppError).statusCode).toBe(422);
        expect((err as AppError).details).toHaveProperty('fromStatus', from);
        expect((err as AppError).details).toHaveProperty('toStatus', to);
      }
    });

    // ─── Unknown status ────────────────────────────────────
    it('rejects unknown from-status', () => {
      expect(() => validateProjectTransition('unknown', 'active')).toThrow(AppError);
    });

    it('rejects unknown to-status', () => {
      expect(() => validateProjectTransition('planning', 'unknown')).toThrow(AppError);
    });
  });
});
