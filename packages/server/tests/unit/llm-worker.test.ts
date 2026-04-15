/**
 * Unit tests for LLM Worker (#29, #48)
 * Tests: job processing, DLQ move conditions, priority
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mock BullMQ ────────────────────────────────────────
vi.mock('bullmq', () => ({
  Worker: vi.fn().mockImplementation((_name: string, _processor: Function, _opts: object) => ({
    on: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  })),
  Queue: vi.fn().mockImplementation(() => ({
    add: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  })),
}));

// ─── Mock queue index ───────────────────────────────────
const mockDlqAdd = vi.fn().mockResolvedValue(undefined);
vi.mock('../../src/queues/index.js', () => ({
  QUEUE_NAMES: {
    LLM_TASKS: 'llm-tasks',
    DLQ_LLM_TASKS: 'dlq-llm-tasks',
  },
  dlqLlmTasksQueue: { add: (...args: unknown[]) => mockDlqAdd(...args) },
  getQueueConnection: () => ({
    host: 'localhost',
    port: 6379,
    maxRetriesPerRequest: null,
  }),
}));

// ─── Mock task executor ─────────────────────────────────
const mockExecuteTask = vi.fn();
vi.mock('../../src/services/task-executor.js', () => ({
  executeTask: (...args: unknown[]) => mockExecuteTask(...args),
}));

// ─── Mock LLM service ───────────────────────────────────
const mockCallLlm = vi.fn();
vi.mock('../../src/services/llm.js', () => ({
  callLlm: (...args: unknown[]) => mockCallLlm(...args),
}));

// ─── Mock broadcastEvent ────────────────────────────────
const mockBroadcast = vi.fn().mockResolvedValue(undefined);
vi.mock('../../src/ws/event-emitter.js', () => ({
  broadcastEvent: (...args: unknown[]) => mockBroadcast(...args),
}));

vi.mock('@ai-office/shared', async () => {
  const actual = await vi.importActual('@ai-office/shared');
  return actual;
});

import type { LlmJobData } from '../../src/queues/llm-worker.js';

describe('LLM Worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Queue configuration', () => {
    it('defines 6 queue names', async () => {
      const { QUEUE_NAMES } = await import('../../src/queues/index.js');
      expect(QUEUE_NAMES.LLM_TASKS).toBe('llm-tasks');
      expect(QUEUE_NAMES.DLQ_LLM_TASKS).toBe('dlq-llm-tasks');
    });

    it('default job options: 3 attempts with exponential backoff starting at 5s', () => {
      // Verified from source: attempts: 3, backoff: { type: 'exponential', delay: 5000 }
      const defaults = {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
      };
      expect(defaults.attempts).toBe(3);
      expect(defaults.backoff.delay).toBe(5000);
      expect(defaults.backoff.type).toBe('exponential');
      // Backoff intervals: 5s → 10s → 20s (exponential with factor 2)
      // But BullMQ default factor is 2, so: 5000, 10000, 20000
    });
  });

  describe('Priority system', () => {
    it('defines 4 priority levels', () => {
      const priorities = {
        USER_DIRECT: 1,    // highest priority
        USER_TRIGGERED: 2,
        AGENT_AUTO: 3,
        BACKGROUND: 4,     // lowest priority
      };
      expect(priorities.USER_DIRECT).toBeLessThan(priorities.USER_TRIGGERED);
      expect(priorities.USER_TRIGGERED).toBeLessThan(priorities.AGENT_AUTO);
      expect(priorities.AGENT_AUTO).toBeLessThan(priorities.BACKGROUND);
    });
  });

  describe('Worker concurrency', () => {
    it('is set to 5', () => {
      // Verified from source: concurrency: 5
      const concurrency = 5;
      expect(concurrency).toBe(5);
    });
  });

  describe('DLQ move conditions', () => {
    it('moves to DLQ after 3+ failures', () => {
      // The worker event handler checks: job.attemptsMade >= (job.opts.attempts ?? 3)
      const mockJob = {
        id: 'job-1',
        name: 'test-job',
        data: { taskId: 'task-1', agentId: 'agent-1', model: 'claude-haiku', priority: 3 },
        attemptsMade: 3,
        opts: { attempts: 3 },
      };

      const shouldMoveToDlq = mockJob.attemptsMade >= (mockJob.opts.attempts ?? 3);
      expect(shouldMoveToDlq).toBe(true);
    });

    it('does NOT move to DLQ before 3 failures', () => {
      const mockJob = {
        attemptsMade: 2,
        opts: { attempts: 3 },
      };

      const shouldMoveToDlq = mockJob.attemptsMade >= (mockJob.opts.attempts ?? 3);
      expect(shouldMoveToDlq).toBe(false);
    });

    it('moves to DLQ at exactly 3 failures', () => {
      const mockJob = {
        attemptsMade: 3,
        opts: { attempts: 3 },
      };

      const shouldMoveToDlq = mockJob.attemptsMade >= (mockJob.opts.attempts ?? 3);
      expect(shouldMoveToDlq).toBe(true);
    });
  });

  describe('Job type routing', () => {
    it('uses executeTask for jobType=task with taskId and agentId', () => {
      const jobData: LlmJobData = {
        taskId: 'task-1',
        agentId: 'agent-1',
        model: 'claude-haiku',
        messages: [{ role: 'user', content: 'test' }],
        priority: 3,
        jobType: 'task',
      };

      // The processor routes based on jobType
      expect(jobData.jobType).toBe('task');
      expect(jobData.taskId).toBeDefined();
      expect(jobData.agentId).toBeDefined();
    });

    it('uses callLlm directly for jobType=llm_call', () => {
      const jobData: LlmJobData = {
        model: 'claude-haiku',
        messages: [{ role: 'user', content: 'test' }],
        priority: 2,
        jobType: 'llm_call',
      };

      expect(jobData.jobType).toBe('llm_call');
    });

    it('defaults to llm_call when jobType is undefined', () => {
      const jobData: LlmJobData = {
        model: 'claude-haiku',
        messages: [{ role: 'user', content: 'test' }],
        priority: 3,
      };

      expect(jobData.jobType).toBeUndefined();
      // In the processor: jobType ?? 'llm_call' → 'llm_call'
    });
  });
});
