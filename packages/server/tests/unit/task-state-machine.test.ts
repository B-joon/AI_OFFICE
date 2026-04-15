/**
 * Unit tests for Task State Machine (#46)
 * Tests: transition matrix validation, allowed/forbidden transitions, event mapping
 */
import { describe, it, expect, vi } from 'vitest';

// Mock modules that trigger env validation / DB connection
vi.mock('../../src/db/index.js', () => ({ db: {} }));
vi.mock('../../src/db/schema.js', () => ({
  tasks: {}, taskEvents: {}, agents: {},
}));
vi.mock('../../src/ws/event-emitter.js', () => ({
  broadcastEvent: vi.fn(),
}));
vi.mock('drizzle-orm', () => ({
  eq: vi.fn(), sql: vi.fn(),
}));

import { validateTransition } from '../../src/services/task-state-machine.js';

describe('TaskStateMachine', () => {
  describe('validateTransition', () => {
    // ─── Allowed transitions ────────────────────────────────
    const ALLOWED: ReadonlyArray<[string, string]> = [
      ['pending', 'assigned'],
      ['pending', 'failed'],
      ['assigned', 'pending'],
      ['assigned', 'in_progress'],
      ['assigned', 'failed'],
      ['in_progress', 'pending'],
      ['in_progress', 'review'],
      ['in_progress', 'completed'],
      ['in_progress', 'failed'],
      ['review', 'in_progress'],
      ['review', 'completed'],
      ['review', 'failed'],
      ['failed', 'pending'],
    ];

    it.each(ALLOWED)('allows %s → %s', (from, to) => {
      expect(validateTransition(from, to)).toBe(true);
    });

    // ─── Forbidden transitions ──────────────────────────────
    const FORBIDDEN: ReadonlyArray<[string, string]> = [
      // completed is final state
      ['completed', 'pending'],
      ['completed', 'assigned'],
      ['completed', 'in_progress'],
      ['completed', 'review'],
      ['completed', 'failed'],
      // failed can only go to pending
      ['failed', 'assigned'],
      ['failed', 'in_progress'],
      ['failed', 'review'],
      ['failed', 'completed'],
      // pending cannot go directly to in_progress/review/completed
      ['pending', 'in_progress'],
      ['pending', 'review'],
      ['pending', 'completed'],
      // assigned cannot go directly to review/completed
      ['assigned', 'review'],
      ['assigned', 'completed'],
      // review cannot go to assigned/pending
      ['review', 'assigned'],
      ['review', 'pending'],
    ];

    it.each(FORBIDDEN)('forbids %s → %s', (from, to) => {
      expect(validateTransition(from, to)).toBe(false);
    });

    // ─── Unknown status ────────────────────────────────────
    it('returns false for unknown from-status', () => {
      expect(validateTransition('nonexistent', 'pending')).toBe(false);
    });

    it('returns false for unknown to-status', () => {
      expect(validateTransition('pending', 'nonexistent')).toBe(false);
    });

    // ─── Self-transitions ──────────────────────────────────
    it('forbids self-transition (pending → pending)', () => {
      expect(validateTransition('pending', 'pending')).toBe(false);
    });

    it('forbids self-transition (in_progress → in_progress)', () => {
      expect(validateTransition('in_progress', 'in_progress')).toBe(false);
    });
  });
});
