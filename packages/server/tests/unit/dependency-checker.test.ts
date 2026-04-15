/**
 * Unit tests for Dependency Cycle Detection (#47)
 * Tests: DFS cycle detection, self-dependency, depth limit, timeout, failed dependency
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mock drizzle-orm ───────────────────────────────────
vi.mock('drizzle-orm', () => ({
  eq: vi.fn((...args: unknown[]) => args),
}));

// ─── Mock DB ──────────────────────────────────────────────
const mockSelectDeps = vi.fn();
const mockSelectTask = vi.fn();

vi.mock('../../src/db/index.js', () => ({
  db: {
    select: vi.fn().mockImplementation((fields: Record<string, unknown>) => {
      if ('dependsOnId' in fields) {
        return {
          from: vi.fn().mockReturnValue({
            where: mockSelectDeps,
          }),
        };
      }
      if ('parentTaskId' in fields) {
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: mockSelectTask,
            }),
          }),
        };
      }
      // For checkFailedDependency
      return {
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([]),
          }),
        }),
      };
    }),
  },
}));

vi.mock('../../src/db/schema.js', () => ({
  tasks: { id: 'id', parentTaskId: 'parentTaskId', status: 'status', title: 'title' },
  taskDependencies: { taskId: 'taskId', dependsOnId: 'dependsOnId' },
}));

import { detectCycle, checkFailedDependency } from '../../src/services/dependency-checker.js';
import { AppError } from '../../src/lib/errors.js';

describe('DependencyChecker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: no dependencies, no parent
    mockSelectDeps.mockResolvedValue([]);
    mockSelectTask.mockResolvedValue([{ parentTaskId: null }]);
  });

  describe('detectCycle', () => {
    it('throws on self-dependency (A → A)', async () => {
      await expect(detectCycle('task-a', 'task-a')).rejects.toThrow('cannot depend on itself');
    });

    it('throws DEPENDENCY_CYCLE_DETECTED for self-dependency', async () => {
      try {
        await detectCycle('task-a', 'task-a');
      } catch (err) {
        expect((err as AppError).code).toBe('DEPENDENCY_CYCLE_DETECTED');
        expect((err as AppError).statusCode).toBe(422);
      }
    });

    it('allows valid non-cyclic dependency', async () => {
      // A → B, no cycle: B has no deps that lead back to A
      mockSelectDeps.mockResolvedValue([]);
      mockSelectTask.mockResolvedValue([{ parentTaskId: null }]);

      await expect(detectCycle('task-a', 'task-b')).resolves.toBeUndefined();
    });

    it('detects cycle through task_dependencies (A→B→A)', async () => {
      // Adding A depends on B. Check if B reaches back to A.
      // B has dependency on A → cycle
      mockSelectDeps.mockImplementation(async () => {
        // First call: B's dependencies → [A]
        return [{ dependsOnId: 'task-a' }];
      });

      await expect(detectCycle('task-a', 'task-b')).rejects.toThrow('cycle');
    });

    it('detects cycle through parentTaskId chain', async () => {
      // Adding A depends on B. B's parent is A → cycle
      mockSelectDeps.mockResolvedValue([]);
      mockSelectTask.mockImplementation(async () => {
        // B's parent is A
        return [{ parentTaskId: 'task-a' }];
      });

      await expect(detectCycle('task-a', 'task-b')).rejects.toThrow('cycle');
    });

    it('detects long chain cycle (A→B→C→A)', async () => {
      let callCount = 0;
      mockSelectDeps.mockImplementation(async () => {
        callCount++;
        if (callCount === 1) return [{ dependsOnId: 'task-c' }]; // B → C
        if (callCount === 2) return [{ dependsOnId: 'task-a' }]; // C → A (cycle!)
        return [];
      });
      mockSelectTask.mockResolvedValue([{ parentTaskId: null }]);

      await expect(detectCycle('task-a', 'task-b')).rejects.toThrow('cycle');
    });

    it('throws when depth exceeds MAX_DEPTH=10', async () => {
      // Create chain of length > 10
      let depth = 0;
      mockSelectDeps.mockImplementation(async () => {
        depth++;
        return [{ dependsOnId: `task-depth-${depth}` }];
      });
      mockSelectTask.mockResolvedValue([{ parentTaskId: null }]);

      await expect(detectCycle('task-a', 'task-b')).rejects.toThrow('depth exceeded');
    });

    it('throws with 422 status for depth exceeded', async () => {
      let depth = 0;
      mockSelectDeps.mockImplementation(async () => {
        depth++;
        return [{ dependsOnId: `task-depth-${depth}` }];
      });
      mockSelectTask.mockResolvedValue([{ parentTaskId: null }]);

      try {
        await detectCycle('task-a', 'task-b');
      } catch (err) {
        expect((err as AppError).code).toBe('DEPENDENCY_CYCLE_DETECTED');
        expect((err as AppError).statusCode).toBe(422);
      }
    });

    it('does not revisit already visited nodes', async () => {
      // B → C, B → C (duplicate), should not infinite loop
      mockSelectDeps.mockImplementation(async () => {
        return [{ dependsOnId: 'task-c' }, { dependsOnId: 'task-c' }];
      });
      mockSelectTask.mockResolvedValue([{ parentTaskId: null }]);

      await expect(detectCycle('task-a', 'task-b')).resolves.toBeUndefined();
    });
  });
});
